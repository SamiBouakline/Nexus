import { useEffect, useMemo, useState } from 'react';
import { ArrowDownToLine, GitCompareArrows, History, Fingerprint, ShieldCheck } from 'lucide-react';
import type { CityState, ScenarioResult } from '../simulation/types';
import type { GeoDataset } from '../geography/openstreetmap';
import type { TransitFeed } from '../geography/gtfs';
import { createProvenanceManifest, NEXUS_MODEL_VERSION, type EnvironmentalSourceProvenance, type ProvenanceManifest } from '../research/provenance';
import './research-data.css';

interface Props {
  state: CityState;
  dataset: GeoDataset | null;
  feed: TransitFeed | null;
  experimentResults: ScenarioResult[] | null;
  experimentSettings: { replicates: number; horizon: number };
  environmentalSources: EnvironmentalSourceProvenance[];
}

const STORAGE_KEY = 'nexus.research-run-ledger.v1';

function download(name: string, value: unknown) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(value, null, 2)], { type: 'application/json' }));
  const a = document.createElement('a'); a.href = url; a.download = name; a.click(); URL.revokeObjectURL(url);
}

export function ResearchReproducibility({ state, dataset, feed, experimentResults, experimentSettings, environmentalSources }: Props) {
  const [runs, setRuns] = useState<ProvenanceManifest[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [leftId, setLeftId] = useState('');
  const [rightId, setRightId] = useState('');

  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || '[]') as ProvenanceManifest[];
      if (Array.isArray(saved)) setRuns(saved.filter((item) => item && item.schema === 'nexus-provenance/1.0'));
    } catch { setRuns([]); }
  }, []);

  useEffect(() => {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(runs.slice(0, 30))); }
    catch { /* The export remains available even when browser storage is unavailable. */ }
  }, [runs]);

  const capture = async () => {
    setBusy(true); setError('');
    try {
      const manifest = await createProvenanceManifest({ state, dataset, feed, experimentResults, experimentSettings, environmentalSources });
      setRuns((old) => [manifest, ...old.filter((item) => item.id !== manifest.id)].slice(0, 30));
      setLeftId(manifest.id);
      if (runs[0]) setRightId(runs[0].id);
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not capture provenance.'); }
    finally { setBusy(false); }
  };

  const left = runs.find((run) => run.id === leftId);
  const right = runs.find((run) => run.id === rightId);
  const changes = useMemo(() => {
    if (!left || !right) return [];
    const names = ['traffic', 'commute', 'airQuality', 'livability'] as const;
    return names.map((key) => ({
      key,
      before: right.results?.simulationMetrics?.[key] ?? null,
      after: left.results?.simulationMetrics?.[key] ?? null,
    }));
  }, [left, right]);

  return <section className="research-data-panel research-provenance-panel">
    <div className="research-data-heading">
      <span className="research-data-icon"><Fingerprint size={17} /></span>
      <div><span>RESEARCH GOVERNANCE / 03</span><h3>Provenance & experiment ledger</h3><p>Versioned run manifests, input fingerprints and side-by-side checkpoint comparisons.</p></div>
      <button className="research-data-action" disabled={busy} onClick={() => void capture()}><ShieldCheck size={13} /> {busy ? 'CAPTURING' : 'CAPTURE RUN'}</button>
    </div>
    <div className="research-data-facts">
      <span><b>MODEL</b> {NEXUS_MODEL_VERSION}</span><span><b>STUDY AREA</b> {dataset?.place ?? 'No imported geography'}</span>
      <span><b>GTFS</b> {feed ? feed.metadata.sha256.slice(0, 12) : 'NOT LOADED'}</span>
      <span><b>EXPERIMENTS</b> {experimentResults?.length ?? 0} result sets</span><span><b>ENVIRONMENT SOURCES</b> {environmentalSources.length}</span>
    </div>
    {error && <p className="research-data-error" role="alert">{error}</p>}
    <div className="research-data-ledger">
      <div className="research-data-ledger-title"><History size={14} /> SAVED CHECKPOINTS <small>{runs.length} / 30 LOCAL RECORDS</small></div>
      {runs.length === 0 ? <p className="research-data-empty">No checkpoint captured yet. Capture a run after importing geography or completing a research experiment.</p> :
        runs.slice(0, 6).map((run) => <div className="research-data-run" key={run.id}><span><b>{run.studyArea}</b><small>{new Date(run.createdAt).toLocaleString()} · {run.modelVersion}</small><code>{run.fingerprints.studyData.slice(0, 20)}…</code></span>
          <button onClick={() => download('nexus-provenance-' + run.id + '.json', run)}><ArrowDownToLine size={13} /> MANIFEST</button>
        </div>)}
    </div>
    {runs.length >= 2 && <>
      <div className="research-data-divider" />
      <div className="research-data-subheading"><GitCompareArrows size={15} /><div><b>Compare checkpoints</b><small>RESULT DIFFERENCES ARE DESCRIPTIVE, NOT CAUSAL</small></div></div>
      <div className="research-data-compare">
        <label>NEWER / LEFT<select value={leftId} onChange={(e) => setLeftId(e.target.value)}>{runs.map((r) => <option key={r.id} value={r.id}>{new Date(r.createdAt).toLocaleString()}</option>)}</select></label>
        <label>REFERENCE / RIGHT<select value={rightId} onChange={(e) => setRightId(e.target.value)}>{runs.map((r) => <option key={r.id} value={r.id}>{new Date(r.createdAt).toLocaleString()}</option>)}</select></label>
      </div>
      {left && right && <div className="research-data-diff">
        <div><b>INPUT FINGERPRINT</b><span>{left.fingerprints.studyData === right.fingerprints.studyData ? 'IDENTICAL' : 'CHANGED'}</span></div>
        <div><b>MODEL VERSION</b><span>{left.modelVersion === right.modelVersion ? 'SAME' : left.modelVersion + ' → ' + right.modelVersion}</span></div>
        {changes.map((item) => <div key={item.key}><b>{item.key.toUpperCase()}</b><span>{item.before === null || item.after === null ? 'NOT RECORDED' : (item.after - item.before > 0 ? '+' : '') + (item.after - item.before).toFixed(2)}</span></div>)}
      </div>}
      <button className="research-data-export-full" onClick={() => download('nexus-checkpoint-comparison.json', { schema: 'nexus-run-comparison/1.0', exportedAt: new Date().toISOString(), left, right, changes, warning: 'Differences between checkpoints are observational and do not by themselves establish causal effects.' })}><ArrowDownToLine size={13} /> EXPORT COMPARISON</button>
    </>}
    <p className="research-data-caveat">Each manifest includes a SHA-256 fingerprint of the study inputs, source metadata, GTFS feed hash, model and algorithm versions, intervention state, experiment settings and summary outputs. The ledger is browser-local; export manifests to preserve them or transfer them between machines. Re-running a manifest is reproducible only when the same source snapshots, software version, settings and random seeds remain available.</p>
  </section>;
}
