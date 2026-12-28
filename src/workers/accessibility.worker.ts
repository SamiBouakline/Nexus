import { analyzeAccessibility } from '../geography/accessibility';
import type { AccessibilityAnalysis } from '../geography/accessibility';
import type { GeoDataset } from '../geography/openstreetmap';

interface RequestMessage {
  type: 'analyze-accessibility';
  dataset: GeoDataset;
}
type ResponseMessage =
  | { type: 'success'; analysis: AccessibilityAnalysis }
  | { type: 'error'; message: string };

const workerScope = self as unknown as {
  onmessage: ((event: MessageEvent<RequestMessage>) => void) | null;
  postMessage: (message: ResponseMessage) => void;
};

workerScope.onmessage = (event) => {
  try {
    if (event.data.type !== 'analyze-accessibility') return;
    const analysis = analyzeAccessibility(event.data.dataset);
    workerScope.postMessage({ type: 'success', analysis });
  } catch (error) {
    workerScope.postMessage({
      type: 'error',
      message: error instanceof Error ? error.message : 'The accessibility analysis failed.',
    });
  }
};
