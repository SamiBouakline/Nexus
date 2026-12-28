import { runUrbanNetworkExperiment } from '../research/urban-experiment';
import type { NetworkExperimentOptions, NetworkExperimentReport } from '../research/urban-experiment';
import type { GeoDataset } from '../geography/openstreetmap';

interface RequestMessage {
  type: 'run-network-study';
  dataset: GeoDataset;
  options: NetworkExperimentOptions;
}
type ResponseMessage =
  | { type: 'success'; report: NetworkExperimentReport }
  | { type: 'error'; message: string };

const workerScope = self as unknown as {
  onmessage: ((event: MessageEvent<RequestMessage>) => void) | null;
  postMessage: (message: ResponseMessage) => void;
};

workerScope.onmessage = (event) => {
  try {
    if (event.data.type !== 'run-network-study') return;
    const report = runUrbanNetworkExperiment(event.data.dataset, event.data.options);
    workerScope.postMessage({ type: 'success', report });
  } catch (error) {
    workerScope.postMessage({
      type: 'error',
      message: error instanceof Error ? error.message : 'The network experiment failed.',
    });
  }
};
