import { runScenarioEnsemble } from '../simulation/engine';

interface ExperimentRequest { type: 'run'; replicates: number; steps: number; baseSeed: number }
interface ExperimentResponse { type: 'success'; results: ReturnType<typeof runScenarioEnsemble> }
interface ExperimentError { type: 'error'; message: string }

const workerScope = self as unknown as {
  onmessage: ((event: MessageEvent<ExperimentRequest>) => void) | null;
  postMessage: (message: ExperimentResponse | ExperimentError) => void;
};

workerScope.onmessage = (event) => {
  try {
    const request = event.data;
    if (request.type !== 'run') return;
    const results = runScenarioEnsemble(request.replicates, request.steps, request.baseSeed);
    workerScope.postMessage({ type: 'success', results });
  } catch (error) {
    workerScope.postMessage({ type: 'error', message: error instanceof Error ? error.message : 'Experiment failed.' });
  }
};
