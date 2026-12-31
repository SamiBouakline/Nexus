import { useEffect, useMemo, useRef, useState } from 'react';
import { Activity, ArrowDownToLine, Download, FileText, FlaskConical, MapPinned, RotateCcw, ShieldCheck } from 'lucide-react';
import type { GeoDataset } from '../geography/openstreetmap';
import {
  formatUrbanReportCsv,
  formatUrbanReportMarkdown,
} from '../research/urban-experiment';
import { compareExperimentSnapshots, createResearchProvenance, NEXUS_MODEL_VERSION } from '../research/provenance';
import type {
  NetworkExperimentReport,
  NetworkExperimentOptions,
  NetworkMetricKey,
  NetworkScenarioResult,
  ZoneId,
} from '../research/urban-experiment';

interface Props {
  dataset: GeoDataset | null;
}

interface WorkerResponse {
  type: 'success' | 'error';
  report?: NetworkExperimentReport;
  message?: string;
}

function downloadFile(name: string, content: string, mime: string): void {
  const url = URL.createObjectURL(new Blob([content], { type: mime }));
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = name;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1200);
}

function slugify(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'study-area';
}

function valueOf(scenario: NetworkScenarioResult, key: NetworkMetricKey): number {
  return scenario.metrics[key].mean;
}

const ZONE_LABELS: Record<ZoneId, string> = {
  'north-west': 'North west',
  'north-east': 'North east',
  'south-west': 'South west',
  'south-east': 'South east',
};

export function NetworkResearchLab({ dataset }: Props) {
  const [replicates, setReplicates] = useState(8);
  const [agents, setAgents] = useState(40);
  const [baseSeed, setBaseSeed] = useState('20261227');
  const [demandSamplingModel, setDemandSamplingModel] = useState<'uniform' | 'built-form-proxy'>('built-form-proxy');
  const [running, setRunning] = useState(false);
  const [error, setError] = useState('');
  const [report, setReport] = useState<NetworkExperimentReport | null>(null);
  const [baselineReport, setBaselineReport] = useState<NetworkExperimentReport | null>(null);
  const workerRef = useRef<Worker | null>(null);

  useEffect(() => () => {
    workerRef.current?.terminate();
    workerRef.current = null;
  }, []);

  const integrated = useMemo(
    () => report?.scenarios.find((scenario) => scenario.id === 'integrated') ?? null,
    [report],
  );
  const baselineIntegrated = useMemo(
    () => baselineReport?.scenarios.find((scenario) => scenario.id === 'integrated') ?? null,
    [baselineReport],
  );
  const experimentComparison = useMemo(() => {
    if (!baselineReport || !report || !baselineIntegrated || !integrated) return [];
    const values = (scenario: NetworkScenarioResult) => Object.fromEntries(
      Object.entries(scenario.metrics).map(([key, summary]) => [key, (summary as { mean: number }).mean]),
    );
    return compareExperimentSnapshots(
      {
        id: baselineReport.generatedAt, label: 'Saved baseline', modelVersion: NEXUS_MODEL_VERSION,
        datasetFingerprint: baselineReport.dataset.fingerprint, metrics: values(baselineIntegrated),
      },
      {
        id: report.generatedAt, label: 'Current run', modelVersion: NEXUS_MODEL_VERSION,
        datasetFingerprint: report.dataset.fingerprint, metrics: values(integrated),
      },
    );
  }, [baselineReport, report, baselineIntegrated, integrated]);

  const runStudy = () => {
    if (!dataset || running) return;
    const seed = Number(baseSeed);
    if (!Number.isSafeInteger(seed) || seed < 1) {
      setError('Use a positive whole-number seed.');
      return;
    }
    setError('');
    setReport(null);
    setRunning(true);
    workerRef.current?.terminate();
    const worker = new Worker(new URL('../workers/network-experiment.worker.ts', import.meta.url), { type: 'module' });
    workerRef.current = worker;
    worker.onmessage = (event: MessageEvent<WorkerResponse>) => {
      worker.terminate();
      workerRef.current = null;
      setRunning(false);
      if (event.data.type === 'success' && event.data.report) setReport(event.data.report);
      else setError(event.data.message ?? 'The experiment did not return a result.');
    };
    worker.onerror = () => {
      worker.terminate();
      workerRef.current = null;
      setRunning(false);
      setError('The research worker stopped unexpectedly. Try fewer agents or a smaller OSM extract.');
    };
    const options: NetworkExperimentOptions = {
      replicates,
      agentsPerReplicate: agents,
      baseSeed: seed,
      demandSamplingModel,
    };
    worker.postMessage({ type: 'run-network-study', dataset, options });
  };

  const exportJson = async () => {
    if (!report) return;
    try {
      const provenance = await createResearchProvenance({
        modelName: 'NEXUS network policy experiment',
        modelVersion: NEXUS_MODEL_VERSION,
        softwareCommit: 'not embedded in this browser build',
        datasetFingerprint: report.dataset.fingerprint,
        baseSeed: report.settings.baseSeed,
        settings: {
          replicates: report.settings.replicates,
          agentsPerReplicate: report.settings.agentsPerReplicate,
          demandSamplingModel: report.settings.demandSamplingModel,
          policyResponse: report.settings.policyResponse,
          congestionResponse: report.settings.congestionResponse,
          assumedCarSpeedKph: report.settings.assumedCarSpeedKph,
          assumedTransitSpeedKph: report.settings.assumedTransitSpeedKph,
          assumedWalkSpeedKph: report.settings.assumedWalkSpeedKph,
        },
        sources: [{
          name: 'OpenStreetMap contributors',
          url: 'https://www.openstreetmap.org/copyright',
          licence: 'Open Database Licence (ODbL)',
          asOfDate: report.dataset.loadedAt.slice(0, 10),
          retrievedAt: report.dataset.loadedAt,
        }],
      });
      const payload = {
        ...report, modelVersion: NEXUS_MODEL_VERSION, provenance,
        baselineComparison: baselineReport ? {
          baselineGeneratedAt: baselineReport.generatedAt,
          baselineDatasetFingerprint: baselineReport.dataset.fingerprint,
          currentDatasetFingerprint: report.dataset.fingerprint,
          sameDataset: baselineReport.dataset.fingerprint === report.dataset.fingerprint,
          integratedScenarioMetricDeltas: experimentComparison,
        } : null,
      };
      downloadFile('nexus-network-study-' + slugify(report.dataset.place) + '.json', JSON.stringify(payload, null, 2), 'application/json');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not create the reproducibility manifest.');
    }
  };

  const exportMarkdown = () => {
    if (!report) return;
    downloadFile('nexus-network-study-' + slugify(report.dataset.place) + '.md', formatUrbanReportMarkdown(report), 'text/markdown;charset=utf-8');
  };

  const exportCsv = () => {
    if (!report) return;
    downloadFile('nexus-network-study-' + slugify(report.dataset.place) + '.csv', formatUrbanReportCsv(report), 'text/csv;charset=utf-8');
  };

  const maxTravelTime = Math.max(1, ...(report?.scenarios.map((scenario) => valueOf(scenario, 'meanTravelTimeMin')) ?? [1]));

  return <section className="network-lab panel" aria-labelledby="network-lab-title">
    <div className="network-lab-heading">
      <div>
        <span className="network-lab-kicker">NEXUS / FIELD EXPERIMENTS / 05</span>
        <h2 id="network-lab-title">Put policy on <em>real streets.</em></h2>
        <p>Move beyond Meridian. NEXUS now samples trips from the imported street graph, routes heterogeneous travellers over mapped roads, and compares policy portfolios on matched populations.</p>
      </div>
      <div className="network-lab-stamp"><FlaskConical size={17} /><span>NETWORK<br />MODEL 01</span></div>
    </div>

    <div className="network-lab-setup">
      <div className="network-lab-dataset">
        <span className="network-lab-dataset-icon"><MapPinned size={17} /></span>
        <div>
          <small>ACTIVE GEOGRAPHIC INPUT</small>
          <strong>{dataset?.place ?? 'No neighbourhood loaded'}</strong>
          <span>{dataset ? dataset.stats.networkNodes.toLocaleString() + ' nodes · ' + dataset.stats.networkEdges.toLocaleString() + ' directed street edges' : 'Load an OSM place in the geographic ingestion panel above to enable network experiments.'}</span>
        </div>
        <b className={dataset ? 'network-status-ready' : 'network-status-idle'}>{dataset ? 'READY' : 'WAITING'}</b>
      </div>

      <div className="network-lab-controls">
        <label>INDEPENDENT REPLICATES
          <select value={replicates} onChange={(event) => setReplicates(Number(event.target.value))}>
            <option value={4}>4 replicates</option>
            <option value={8}>8 replicates</option>
            <option value={16}>16 replicates</option>
            <option value={32}>32 replicates</option>
          </select>
        </label>
        <label>TRAVELLERS / REPLICATE
          <select value={agents} onChange={(event) => setAgents(Number(event.target.value))}>
            <option value={24}>24 travellers</option>
            <option value={40}>40 travellers</option>
            <option value={64}>64 travellers</option>
            <option value={96}>96 travellers</option>
          </select>
        </label>
        <label>DEMAND SAMPLING
          <select value={demandSamplingModel} onChange={(event) => setDemandSamplingModel(event.target.value as 'uniform' | 'built-form-proxy')}>
            <option value="built-form-proxy">Built-form activity proxy</option>
            <option value="uniform">Uniform baseline</option>
          </select>
        </label>
        <label>REPRODUCIBILITY SEED
          <input value={baseSeed} inputMode="numeric" onChange={(event) => setBaseSeed(event.target.value.replace(/[^0-9]/g, '').slice(0, 10))} />
        </label>
        <button className="network-run-button" onClick={runStudy} disabled={!dataset || running}>
          {running ? <><Activity size={15} className="network-spin" /> Calculating network runs…</> : <><FlaskConical size={15} /> Run matched study</>}
        </button>
      </div>
      {error && <p className="network-lab-error" role="alert">{error}</p>}
      {running && <div className="network-progress" role="status"><span /> Building mode-specific routes and evaluating matched populations in a background worker.</div>}
    </div>

    <div className="network-method-strip">
      <span><ShieldCheck size={14} /> FIXED ORIGIN–DESTINATION PAIRS</span>
      <span>DIRECTED OSM ROUTES</span>
      <span>PAIRED COUNTERFACTUALS</span>
      <span>PARAMETER SENSITIVITY</span>
    </div>
    <p className="network-model-boundary">MODEL BOUNDARY / Travellers remain synthetic. The built-form option weights trip origins and destinations using nearby OSM building and amenity density; it is an activity proxy, not population or observed travel demand. Uniform sampling is retained as a baseline. Policy portfolios change assumed mode-choice behaviour; this version does not rebuild streets, or ingest GTFS schedules or observed traffic.</p>

    {report ? <>
      <div className="network-report-head">
        <div>
          <span className="network-lab-kicker">RESULTS / {report.dataset.fingerprint}</span>
          <h3>{report.dataset.place}</h3>
          <p>Generated {new Date(report.generatedAt).toLocaleString()} · {report.settings.replicates} populations × {report.settings.agentsPerReplicate} travellers · seed {report.settings.baseSeed}</p>
        </div>
        <div className="network-report-actions">
          <button onClick={exportMarkdown}><FileText size={14} /> Report</button>
          <button onClick={exportJson}><Download size={14} /> JSON</button>
          <button onClick={exportCsv}><ArrowDownToLine size={14} /> CSV</button>
          <button aria-label="Clear experiment results" onClick={() => setReport(null)}><RotateCcw size={14} /></button>
        </div>
      </div>

      <div className="network-result-section">
        <div className="network-section-title"><span>01</span><div><b>Policy portfolios</b><small>MEAN ACROSS REPLICATES · TRIP TIME ± SAMPLE SD</small></div></div>
        <div className="network-chart">
          {report.scenarios.map((scenario) => {
            const time = scenario.metrics.meanTravelTimeMin;
            const width = Math.max(2, time.mean / maxTravelTime * 100);
            return <div className="network-chart-row" key={scenario.id}>
              <div className="network-chart-label"><b>{scenario.name}</b><small>{time.mean.toFixed(2)} ± {time.standardDeviation.toFixed(2)} min · {time.confidenceInterval95 ? '95% CI ' + time.confidenceInterval95.lower.toFixed(2) + '–' + time.confidenceInterval95.upper.toFixed(2) : 'CI n/a'}</small></div>
              <div className="network-chart-track"><span style={{ width: width + '%' }} /></div>
              <strong>{scenario.metrics.carSharePct.mean.toFixed(1)}% <small>car</small></strong>
            </div>;
          })}
        </div>
        <div className="network-result-table-wrap">
          <table className="network-result-table">
            <thead><tr><th>Policy portfolio</th><th>Trip time</th><th>Walk</th><th>Transit*</th><th>Car</th><th>Unrouted</th></tr></thead>
            <tbody>{report.scenarios.map((scenario) => <tr key={scenario.id}>
              <td><b>{scenario.name}</b></td>
              <td>{scenario.metrics.meanTravelTimeMin.mean.toFixed(2)} ± {scenario.metrics.meanTravelTimeMin.standardDeviation.toFixed(2)} min <small>{scenario.metrics.meanTravelTimeMin.confidenceInterval95 ? '[' + scenario.metrics.meanTravelTimeMin.confidenceInterval95.lower.toFixed(2) + ', ' + scenario.metrics.meanTravelTimeMin.confidenceInterval95.upper.toFixed(2) + ']' : '—'}</small></td>
              <td>{scenario.metrics.walkingSharePct.mean.toFixed(1)}%</td>
              <td>{scenario.metrics.transitSharePct.mean.toFixed(1)}%</td>
              <td>{scenario.metrics.carSharePct.mean.toFixed(1)}%</td>
              <td>{scenario.metrics.unroutedSharePct.mean.toFixed(1)}%</td>
            </tr>)}</tbody>
          </table>
        </div>
        <p className="network-caption">* Transit is represented by a fixed-speed trip on the motor-accessible street graph, not by mapped transit routes or service schedules. Trip-time spread is variation across synthetic populations, not observed travel-time uncertainty.</p>
      </div>

      <div className="network-analysis-grid">
        <section className="network-analysis-card">
          <div className="network-section-title"><span>02</span><div><b>Matched counterfactuals</b><small>POLICY MINUS NO-POLICY BASELINE</small></div></div>
          <p>Each policy is tested against the same origins, destinations, traveller profiles and random choice values within every replicate.</p>
          <div className="network-result-table-wrap">
            <table className="network-result-table compact">
              <thead><tr><th>Portfolio</th><th>Trip time Δ</th><th>Car Δ</th><th>Walk Δ</th></tr></thead>
              <tbody>{report.counterfactuals.map((item) => {
                const time = item.deltas.meanTravelTimeMin;
                const ci = time.confidenceInterval95;
                return <tr key={item.scenarioId}>
                  <td><b>{item.scenarioName}</b></td>
                  <td>{time.mean > 0 ? '+' : ''}{time.mean.toFixed(2)} <small>{ci ? '[' + ci.lower.toFixed(2) + ', ' + ci.upper.toFixed(2) + ']' : '—'}</small></td>
                  <td>{item.deltas.carSharePct.mean > 0 ? '+' : ''}{item.deltas.carSharePct.mean.toFixed(1)} pp</td>
                  <td>{item.deltas.walkingSharePct.mean > 0 ? '+' : ''}{item.deltas.walkingSharePct.mean.toFixed(1)} pp</td>
                </tr>;
              })}</tbody>
            </table>
          </div>
          <p className="network-caption">Intervals use a two-sided Student-t 95% critical value on replicate-level statistics; paired scenario deltas use within-replicate differences. All intervals are conditional on the synthetic model and chosen OSM extract, not confidence statements about real-world city outcomes.</p>
        </section>

        <section className="network-analysis-card">
          <div className="network-section-title"><span>03</span><div><b>Robustness / sensitivity</b><small>INTEGRATED PACKAGE · ONE FACTOR AT A TIME</small></div></div>
          <p>Three assumptions are shifted while keeping the street network and replicate populations fixed.</p>
          <div className="network-sensitivity-list">{report.sensitivity.map((item) => <div className="network-sensitivity-row" key={item.id}>
            <b>{item.label}</b>
            <div><span>{item.low.parameterValue}{item.unit}</span><strong>{item.low.meanTravelTimeMin.mean.toFixed(2)} min</strong></div>
            <div><span>{item.nominal.parameterValue}{item.unit} · nominal</span><strong>{item.nominal.meanTravelTimeMin.mean.toFixed(2)} min</strong></div>
            <div><span>{item.high.parameterValue}{item.unit}</span><strong>{item.high.meanTravelTimeMin.mean.toFixed(2)} min</strong></div>
          </div>)}</div>
        </section>
      </div>

      <div className="network-zone-section">
        <div className="network-section-title"><span>04</span><div><b>Spatially differentiated outcomes</b><small>INTEGRATED PACKAGE · ORIGIN QUADRANTS</small></div></div>
        <p>Trips are grouped by the geographic quadrant of their origin. Zone-level summaries show how a single city-wide average can conceal local differences.</p>
        <div className="network-zone-grid">{integrated?.zones.map((zone) => <article className="network-zone-card" key={zone.zone}>
          <span>{ZONE_LABELS[zone.zone]}</span>
          <strong>{zone.meanTravelTimeMin.mean.toFixed(2)}<small> min</small></strong>
          <div><span>WALK SHARE</span><b>{zone.walkingSharePct.mean.toFixed(1)}%</b></div>
          <div><span>CAR SHARE</span><b>{zone.carSharePct.mean.toFixed(1)}%</b></div>
          <small className="network-zone-count">≈ {zone.trips} trips / replicate</small>
        </article>)}</div>
      </div>

      <section className="network-experiment-comparison">
        <div className="network-section-title"><span>05</span><div><b>Experiment-to-experiment comparison</b><small>INTEGRATED POLICY PACKAGE · SEPARATE SEEDED RUNS</small></div></div>
        <div className="network-experiment-compare-controls">
          <button className="workspace-secondary-action" onClick={() => setBaselineReport(report)}>Set current run as comparison baseline</button>
          <button className="workspace-secondary-action" disabled={!baselineReport} onClick={() => setBaselineReport(null)}>Clear baseline</button>
          {baselineReport && <small>Baseline captured {new Date(baselineReport.generatedAt).toLocaleString()} · dataset {baselineReport.dataset.fingerprint}</small>}
        </div>
        {baselineReport && experimentComparison.length > 0 ? <>
          {baselineReport.dataset.fingerprint !== report.dataset.fingerprint && <p className="network-comparison-warning">The baseline uses a different OSM dataset fingerprint. These differences are descriptive, not a controlled estimate of the effect of changed model settings alone.</p>}
          <div className="network-result-table-wrap">
            <table className="network-result-table compact">
              <thead><tr><th>Integrated metric</th><th>Baseline</th><th>Current</th><th>Δ</th></tr></thead>
              <tbody>{experimentComparison.map((item) => <tr key={item.metric}>
                <td><b>{item.metric}</b></td><td>{item.baseline.toFixed(3)}</td><td>{item.comparison.toFixed(3)}</td>
                <td>{item.absoluteDelta > 0 ? '+' : ''}{item.absoluteDelta.toFixed(3)}{item.percentDelta === null ? '' : ' (' + (item.percentDelta > 0 ? '+' : '') + item.percentDelta.toFixed(1) + '%)'}</td>
              </tr>)}</tbody>
            </table>
          </div>
        </> : <p className="network-caption">Capture one run as the baseline, then run the experiment again. The comparison reports changes in integrated-package metrics and preserves both input fingerprints.</p>}
      </section>

      <div className="network-report-footer">
        <div><ShieldCheck size={16} /><span><b>Reproducible research record</b><small>Dataset fingerprint, OSM counts, random seed, settings, replicate metrics, matched deltas, sensitivity sweeps and methodology are embedded in the JSON report.</small></span></div>
        <div className="network-report-footer-meta"><span>OSM: {report.dataset.counts.networkNodes.toLocaleString()} NODES</span><span>{report.dataset.fingerprint}</span></div>
      </div>
    </> : <div className="network-empty-state">
      <div className="network-empty-mark"><FlaskConical size={22} /></div>
      <div><b>{dataset ? 'A real street network is ready to test.' : 'Your field study starts with a place.'}</b>
        <p>{dataset ? 'Run the matched experiment to compare five policy portfolios, quantify robustness, inspect quadrant-level effects and export a reproducible report.' : 'Load a city or neighbourhood using Geographic Ingestion above. The experiment will then use that imported street graph rather than the fictional Meridian grid.'}</p>
      </div>
      <span>FIELD STUDY / 001</span>
    </div>}
  </section>;
}
