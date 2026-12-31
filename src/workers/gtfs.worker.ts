import { findScheduledJourney, importGtfsZip } from '../geography/gtfs';
import type { GtfsImportMetadata, TransitFeed, TransitJourney } from '../geography/gtfs';
import type { TransitRealtimeSnapshot } from '../geography/gtfs-realtime';

type RequestMessage =
  | { type: 'parse-gtfs'; buffer: ArrayBuffer; metadata: GtfsImportMetadata }
  | { type: 'hydrate-feed'; feed: TransitFeed }
  | {
      type: 'find-journey';
      originStopId: string;
      destinationStopId: string;
      serviceDate: string;
      departureTime: string;
      transferBufferMinutes: number;
      realtime?: TransitRealtimeSnapshot | null;
    };

type ResponseMessage =
  | { type: 'parsed'; feed: TransitFeed }
  | { type: 'hydrated' }
  | { type: 'journey'; journey: TransitJourney | null }
  | { type: 'error'; operation: 'parse' | 'journey'; message: string };

const workerScope = self as unknown as {
  onmessage: ((event: MessageEvent<RequestMessage>) => void) | null;
  postMessage: (message: ResponseMessage) => void;
};

let activeFeed: TransitFeed | null = null;

workerScope.onmessage = async (event) => {
  const message = event.data;
  if (message.type === 'hydrate-feed') {
    activeFeed = message.feed;
    workerScope.postMessage({ type: 'hydrated' });
    return;
  }

  if (message.type === 'parse-gtfs') {
    try {
      activeFeed = await importGtfsZip(message.buffer, message.metadata);
      workerScope.postMessage({ type: 'parsed', feed: activeFeed });
    } catch (error) {
      activeFeed = null;
      workerScope.postMessage({
        type: 'error',
        operation: 'parse',
        message: error instanceof Error ? error.message : 'The GTFS import failed.',
      });
    }
    return;
  }

  if (message.type === 'find-journey') {
    try {
      if (!activeFeed) throw new Error('Import a GTFS feed before searching its schedule.');
      const journey = findScheduledJourney(
        activeFeed,
        message.originStopId,
        message.destinationStopId,
        message.serviceDate,
        message.departureTime,
        message.transferBufferMinutes,
        message.realtime ?? null,
      );
      workerScope.postMessage({ type: 'journey', journey });
    } catch (error) {
      workerScope.postMessage({
        type: 'error',
        operation: 'journey',
        message: error instanceof Error ? error.message : 'The scheduled journey search failed.',
      });
    }
  }
};
