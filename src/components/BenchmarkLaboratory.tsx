import { useMemo, useState } from 'react';
import { Activity, ArrowDownToLine, BarChart3, FileSpreadsheet, GitCompareArrows, Upload } from 'lucide-react';
import { compareCityBenchmarks, parseCityBenchmarkCsv } from '../research/city-benchmarks';
import type { CityBenchmarkReport } from '../research/city-benchmarks';
import { createResearchProvenance } from '../research/provenance';

function saveJson(value: unknown) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(value, null, 2)], { type: 'application/json' }));
  const anchor = document.createElement('a');
  anchor.href = url; anchor.download = 'nexus-city-benchmark-report.json'; anchor.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const CSV_TEMPLATE = 'city,observation_id,mode,predicted_minutes,observed_minutes,source_name,source_url,licence,as_of_date,model_version,dataset_version\n';

export function BenchmarkLaboratory() {
  const [reports, setReports] = useState<CityBenchmarkReport[]>([]);
  const [baseline, setBaseline] = useState<CityBenchmarkReport[]>([]);
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');
  const comparisons = useMemo(() => compareCityBenchmarks(baseline, reports), [baseline, reports]);

  const exportReports = async () => {
    if (!reports.length) return;
    try {
      const provenanceManifests = await Promise.all(reports.map((report) => createResearchProvenance({
        modelName: 'NEXUS empirical city travel-time benchmark',
        modelVersion: report.modelVersion,
        softwareCommit: 'not embedded in this browser build',
        datasetFingerprint: report.inputFingerprint,
        baseSeed: report.baseSeed,
        settings: { city: report.city, mode: report.mode, sampleCount: report.sampleCount, metrics: JSON.stringify(report.metrics) },
        sources: [{
          name: report.source.name, url: report.source.url, licence: report.source.licence,
          asOfDate: report.source.asOfDate, retrievedAt: report.generatedAt,
          contentHash: report.inputFingerprint,
        }],
      }, report.generatedAt)));
      saveJson({ schema: 'nexus-benchmark-suite/1.0', exportedAt: new Date().toISOString(), reports, comparisons, provenanceManifests });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not create benchmark provenance manifests.');
    }
  };

  const importCsv = async (file?: File) => {
    if (!file) return;
    setError(''); setStatus('');
    try {
      const parsed = parseCityBenchmarkCsv(await file.text());
      setBaseline(reports);
      setReports(parsed);
      setStatus(parsed.length + ' city/mode benchmark group(s) computed from ' +
        parsed.reduce((sum, report) => sum + report.sampleCount, 0).toLocaleString() + ' matched observations.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not process this benchmark CSV.');
    }
  };

  const downloadTemplate = () => {
    const url = URL.createObjectURL(new Blob([CSV_TEMPLATE], { type: 'text/csv' }));
    const anchor = document.createElement('a'); anchor.href = url; anchor.download = 'nexus-city-benchmark-template.csv'; anchor.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  return <section className="panel benchmark-laboratory" aria-labelledby="benchmark-laboratory-title">
    <div className="research-panel-head">
      <span className="research-head-icon"><BarChart3 size={17} /></span>
      <span><b id="benchmark-laboratory-title">Empirical city benchmark suite</b><small>MATCHED OBSERVATIONS · ERROR METRICS · VERSIONED COMPARISONS</small></span>
    </div>
    <p className="research-description">Import independent observed-versus-predicted travel-time records for multiple cities. NEXUS calculates MAE, RMSE, signed bias, median absolute error and deterministic bootstrap 95% intervals. Each city/mode group retains source, licence and as-of-date metadata.</p>
    <div className="benchmark-actions">
      <button className="workspace-secondary-action" onClick={downloadTemplate}><FileSpreadsheet size={14} /> CSV template</button>
      <label className="workspace-secondary-action"><Upload size={14} /> Import benchmark CSV<input type="file" accept=".csv,text/csv" onChange={(event) => { void importCsv(event.currentTarget.files?.[0]); event.currentTarget.value = ''; }} /></label>
      <button className="workspace-secondary-action" disabled={!reports.length} onClick={() => void exportReports()}><ArrowDownToLine size={14} /> Export reports + provenance</button>
    </div>
    {error && <p className="research-error">{error}</p>}
    {status && <p className="environment-observations-success"><Activity size={13} /> {status}</p>}
    {reports.length > 0 && <>
      <div className="benchmark-report-grid">
        {reports.map((report) => <article className="benchmark-report-card" key={report.benchmarkId}>
          <div><b>{report.city}</b><span>{report.mode.toUpperCase()}</span></div>
          <small>{report.sampleCount.toLocaleString()} matched reference records · {report.source.asOfDate}</small>
          <div className="benchmark-primary-metric"><strong>{report.metrics.meanAbsoluteError.toFixed(2)} min</strong><small>MEAN ABSOLUTE ERROR</small></div>
          <div className="benchmark-metric-strip">
            <span><small>RMSE</small><b>{report.metrics.rootMeanSquaredError.toFixed(2)} min</b></span>
            <span><small>BIAS</small><b>{report.metrics.meanBias > 0 ? '+' : ''}{report.metrics.meanBias.toFixed(2)} min</b></span>
            <span><small>MEDIAN ABS. ERROR</small><b>{report.metrics.medianAbsoluteError.toFixed(2)} min</b></span>
          </div>
          <small>Bootstrap 95% MAE interval: {report.metrics.maeConfidenceInterval95.lower.toFixed(2)}–{report.metrics.maeConfidenceInterval95.upper.toFixed(2)} min</small>
          <small>Source: {report.source.name} · {report.modelVersion} / {report.datasetVersion}</small>
          <small className="benchmark-fingerprint">INPUT {report.inputFingerprint}</small>
        </article>)}
      </div>
      {comparisons.length > 0 && <div className="benchmark-comparison">
        <h3><GitCompareArrows size={15} /> Run-to-run comparison</h3>
        {comparisons.map((item) => <div key={item.benchmarkId}><span>{item.city} · {item.mode}</span><b>{item.maeDelta > 0 ? '+' : ''}{item.maeDelta.toFixed(2)} min MAE</b><small>{item.previousFingerprint} → {item.currentFingerprint}</small></div>)}
      </div>}
      {reports.map((report) => <details className="benchmark-limitations" key={report.benchmarkId}><summary>{report.city} methodology and limitations</summary><p>Reference: {report.source.name} · {report.source.url} · {report.source.licence}. Observation vintage: {report.source.asOfDate}.</p><ul>{report.limitations.map((item) => <li key={item}>{item}</li>)}</ul></details>)}
    </>}
    <p className="research-method-note">No city observations are bundled or fabricated. A benchmark becomes empirical only when the uploaded reference records are independent of the predictions being assessed and the trip definitions, time windows, units and matching rules are comparable.</p>
  </section>;
}
