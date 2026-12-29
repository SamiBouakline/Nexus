import { importGtfsZip } from '../geography/gtfs';
import type { GtfsImportMetadata, TransitFeed } from '../geography/gtfs';

interface RequestMessage {
  type: 'parse-gtfs';
  buffer: ArrayBuffer;
  metadata: GtfsImportMetadata;
}
type ResponseMessage =
  | { type: 'success'; feed: TransitFeed }
  | { type: 'error'; message: string };

const workerScope = self as unknown as {
  onmessage: ((event: MessageEvent<RequestMessage>) => void) | null;
  postMessage: (message: ResponseMessage) => void;
};

workerScope.onmessage = async (event) => {
  try {
    if (event.data.type !== 'parse-gtfs') return;
    const feed = await importGtfsZip(event.data.buffer, event.data.metadata);
    workerScope.postMessage({ type: 'success', feed });
  } catch (error) {
    workerScope.postMessage({
      type: 'error',
      message: error instanceof Error ? error.message : 'The GTFS import failed.',
    });
  }
};
