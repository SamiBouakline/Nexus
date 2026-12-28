import { useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import {
  Activity, ArrowDownRight, ArrowUpRight, Building2, CarFront, Check,
  ChevronDown, Clock3, Download, Footprints, GitCompareArrows, Leaf,
  MapPin, Pause, Play, RotateCcw, SlidersHorizontal, TrainFront,
  Users, Wallet, Waypoints, X,
} from 'lucide-react';
import type { CityMetrics, InterventionId, Layer, ScenarioResult, SimEvent } from './simulation/types';
import { CityCanvas } from './components/CityCanvas';
import { ResearchStudio } from './components/ResearchStudio';
import { applyIntervention, createInitialState, INTERVENTIONS, runScenarioEnsemble, SCENARIOS, stepSimulation } from './simulation/engine';

const initial = createInitialState();
const speeds = [1, 2, 4] as const;
const layerOptions: { id: Layer; label: string }[] = [
  { id: 'traffic', label: 'Traffic' }, { id: 'activity', label: 'Activity' },
  { id: 'zoning', label: 'Zoning' }, { id: 'transit', label: 'Transit' },
];

function Metric({ label, value, unit, icon, history, inverse = false }: {
  label: string; value: number; unit: string; icon: ReactNode; history: number[]; inverse?: boolean;
}) {
  const delta = value - (history[0] ?? value);
  const good = inverse ? delta <= 0 : delta >= 0;
  const Trend = delta < 0 ? ArrowDownRight : ArrowUpRight;
  const min = Math.min(...history);
  const range = Math.max(1, Math.max(...history) - min);
  const points = history.map((v, i) => {
    const x = history.length < 2 ? 50 : i / (history.length - 1) * 100;
    const y = 29 - ((v - min) / range) * 22;
    return x + ',' + y;
  }).join(' ');
  return <article className="metric-card">
    <div className="metric-topline"><span className="metric-icon">{icon}</span><span className="metric-label">{label}</span>
      <span className={'metric-change ' + (good ? 'is-good' : 'is-muted')}><Trend size={12} />{Math.abs(delta).toFixed(1)}</span>
    </div>
    <div className="metric-value-row"><strong>{value.toFixed(1)}</strong><span>{unit}</span></div>
    <div className="metric-bottomline"><span>MODEL INDICATOR</span><svg className="sparkline" viewBox="0 0 100 32" preserveAspectRatio="none"><polyline points={points || '0,20 100,20'} fill="none" stroke={good ? '#d5ef79' : '#ff9b73'} strokeWidth="2" strokeLinecap="round" /></svg></div>
  </article>;
}

function EventItem({ event }: { event: SimEvent }) {
  return <article className="event-row"><span className={'event-dot ' + event.tone} /><div className="event-copy">
    <div className="event-heading"><strong>{event.title}</strong><time>T+{String(event.tick).padStart(3, '0')}</time></div><p>{event.detail}</p>
  </div></article>;
}

function Modal({ results, close }: { results: ScenarioResult[]; close: () => void }) {
  const base = results.find((item) => item.scenario === 'Business as usual')?.metrics;
  return <div className="modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) close(); }}>
    <section className="comparison-modal" role="dialog" aria-modal="true" aria-labelledby="comparison-title">
      <div className="modal-heading"><div><span className="eyebrow">EXPERIMENT SERIES / 08 REPLICATES / 180 TICKS</span><h2 id="comparison-title">Four possible futures.</h2>
        <p>Each portfolio is replayed from eight deterministic starting populations. Values show mean ± sample standard deviation.</p></div>
        <button className="icon-button" onClick={close} aria-label="Close comparison"><X size={18} /></button>
      </div>
      <div className="comparison-table-wrap"><table className="comparison-table"><thead><tr>
        <th>Portfolio</th><th>Traffic <small>↓ lower</small></th><th>Commute <small>↓ lower</small></th><th>Air <small>↑ higher</small></th><th>Livability <small>↑ higher</small></th>
      </tr></thead><tbody>{results.map((item) => <tr key={item.scenario}>
        <td><strong>{item.scenario}</strong>{item.scenario === 'Business as usual' && <span className="baseline-tag">CONTROL</span>}</td>
        <td className={base && item.metrics.traffic < base.traffic ? 'table-better' : ''}>{item.metrics.traffic.toFixed(1)} ± {(item.uncertainty?.traffic ?? 0).toFixed(1)}</td>
        <td className={base && item.metrics.commute < base.commute ? 'table-better' : ''}>{item.metrics.commute.toFixed(1)} ± {(item.uncertainty?.commute ?? 0).toFixed(1)}</td>
        <td className={base && item.metrics.airQuality > base.airQuality ? 'table-better' : ''}>{item.metrics.airQuality.toFixed(1)} ± {(item.uncertainty?.airQuality ?? 0).toFixed(1)}</td>
        <td className={base && item.metrics.livability > base.livability ? 'table-better' : ''}>{item.metrics.livability.toFixed(1)} ± {(item.uncertainty?.livability ?? 0).toFixed(1)}</td>
      </tr>)}</tbody></table></div>
      <div className="method-note"><Activity size={15} /><span>Illustrative synthetic model output. Variation describes sensitivity to starting populations, not confidence about a real city.</span></div>
    </section>
  </div>;
}

export default function App() {
  const [state, setState] = useState(initial);
  const [running, setRunning] = useState(false);
  const [speed, setSpeed] = useState<(typeof speeds)[number]>(1);
  const [layer, setLayer] = useState<Layer>('traffic');
  const [district, setDistrict] = useState('Central district');
  const [scenarioId, setScenarioId] = useState('baseline');
  const [history, setHistory] = useState<CityMetrics[]>([initial.metrics]);
  const [results, setResults] = useState<ScenarioResult[] | null>(null);

  useEffect(() => {
    if (!running) return;
    const timer = window.setInterval(() => setState((current) => stepSimulation(current)), 850 / speed);
    return () => window.clearInterval(timer);
  }, [running, speed]);

  useEffect(() => {
    setHistory((old) => {
      const last = old[old.length - 1];
      if (last && last.traffic === state.metrics.traffic && last.commute === state.metrics.commute &&
          last.airQuality === state.metrics.airQuality && last.livability === state.metrics.livability) return old;
      return [...old.slice(-27), state.metrics];
    });
  }, [state.metrics]);

  const zone = useMemo(() => {
    const businesses = state.businesses.filter((item) => {
      const c = item.node % 12;
      const r = Math.floor(item.node / 12);
      if (district === 'Harbour district') return r >= 6;
      if (district === 'Innovation quarter') return c >= 8 && r <= 4;
      if (district === 'Central district') return c >= 4 && c <= 7 && r >= 2 && r <= 5;
      if (district === 'Old quarter') return c <= 3 && r <= 3;
      return !(r >= 6 || (c >= 8 && r <= 4) || (c >= 4 && c <= 7 && r >= 2 && r <= 5) || (c <= 3 && r <= 3));
    });
    return { count: businesses.length, activity: businesses.length ? businesses.reduce((s, b) => s + b.revenue, 0) / businesses.length : 0 };
  }, [district, state.businesses]);

  const implemented = new Set(state.interventions.map((item) => item.id));
  const selectedScenario = SCENARIOS.find((item) => item.id === scenarioId);
  const clock = String(Math.floor((state.tick % 120) / 5)).padStart(2, '0') + ':' + String((state.tick % 5) * 12).padStart(2, '0');

  const reset = () => {
    setRunning(false); setState(createInitialState()); setHistory([initial.metrics]);
    setScenarioId('baseline'); setResults(null);
  };

  const loadScenario = (id: string) => {
    const preset = SCENARIOS.find((item) => item.id === id);
    if (!preset) return;
    let next = createInitialState();
    for (const intervention of preset.interventions) next = applyIntervention(next, intervention);
    setRunning(false); setState(next); setHistory([initial.metrics, next.metrics]);
    setScenarioId(preset.id); setResults(null);
  };

  const applyPolicy = (id: InterventionId) => {
    setState((current) => applyIntervention(current, id)); setScenarioId('custom');
  };

  const exportState = () => {
    const payload = { product: 'NEXUS', world: 'Meridian', exportedAt: new Date().toISOString(),
      notice: 'Synthetic simulation output; not a calibrated digital twin or real-world forecast.', state };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = 'nexus-meridian-tick-' + String(state.tick).padStart(5, '0') + '.json';
    document.body.appendChild(a); a.click(); a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const interventions: { id: InterventionId; icon: ReactNode; tag: string }[] = [
    { id: 'rapid-transit', icon: <TrainFront size={17} />, tag: 'MOBILITY' },
    { id: 'pedestrian-core', icon: <Footprints size={17} />, tag: 'PUBLIC REALM' },
    { id: 'mixed-use', icon: <Building2 size={17} />, tag: 'LAND USE' },
    { id: 'green-network', icon: <Leaf size={17} />, tag: 'ENVIRONMENT' },
    { id: 'congestion-pricing', icon: <Wallet size={17} />, tag: 'DEMAND MGMT.' },
  ];

  const walkShare = state.agents.filter((a) => a.mode === 'walk').length / Math.max(1, state.agents.length) * 100;
  const transitShare = state.agents.filter((a) => a.mode === 'transit').length / Math.max(1, state.agents.length) * 100;

  return <div className="app-shell">
    <header className="topbar">
      <a className="brand-lockup" href="#" aria-label="NEXUS home"><span className="brand-mark"><Waypoints size={21} /></span>
        <span><b className="brand-name">NEXUS <i>/</i> FIELDNOTES</b><small className="brand-caption">NOTES ON HOW CITIES WORK</small></span>
      </a>
      <nav className="topbar-center atlas-nav" aria-label="Main navigation"><a href="#atlas">THE ATLAS</a><a href="#readings">READINGS</a><a href="#interventions">POLICY DESK</a><a href="#research">RESEARCH</a></nav>
      <div className="topbar-right"><span className="environment-tag">SANDBOX ENVIRONMENT</span><span className="avatar">NX</span></div>
    </header>
    <main className="main-content">
      <section className="page-heading fieldnote-hero">
        <div className="hero-copy">
          <div className="breadcrumb"><span>FIELDNOTES</span><span>/</span><span>URBAN SYSTEMS</span><span>/</span><b>MERIDIAN, 001</b></div>
          <div className="hero-overline"><span className="hero-rule" /> AN ATLAS OF POSSIBLE CITIES <span className="hero-edition">VOL. 01 / 2026</span></div>
          <h1>A city is a draft.<br /><em>We keep editing.</em></h1>
          <p>NEXUS is a place to pull an urban system apart, change one of its rules, and watch the consequences move through the whole.</p>
        </div>
        <aside className="hero-margin" aria-label="Field note metadata">
          <div className="hero-margin-number">01<span>/</span>04</div>
          <div className="hero-margin-copy"><span>THE SPECIMEN</span><b>Meridian</b><small>A synthetic city model<br />with a real-world lens.</small></div>
          <div className="clock-card"><span className="clock-icon"><Clock3 size={17} /></span><span><small>MODEL TIME</small><b>DAY {String(Math.floor(state.tick / 120) + 1).padStart(2, '0')} <i>·</i> ${clock}</b></span><span className="clock-tick">T+{String(state.tick).padStart(4, '0')}</span></div>
        </aside>
        <div className="hero-folio" aria-hidden="true">N° 001</div>
      </section>

      <div className="section-annotation"><span>01 — THE CITY, IN MOTION</span><i /> <span>SELECT A DISTRICT / CHANGE A LAYER / RUN THE CLOCK</span></div>

      <section className="workspace-grid"><div className="map-column">
        <section className="panel map-panel" id="atlas">
          <div className="panel-heading map-heading"><div className="panel-title-group"><span className="panel-icon"><MapPin size={17} /></span><span><h2>Meridian / street fabric</h2><p>96 NODES <i>·</i> 5 DISTRICTS <i>·</i> MODEL 01</p></span></div>
            <div className="map-heading-right"><span className="model-status"><i /> ENGINE ONLINE</span><button className="export-button" onClick={exportState}><Download size={13} /> EXPORT STATE</button></div>
          </div>
          <div className="map-toolbar"><div className="layer-tabs" role="tablist" aria-label="Map layers">{layerOptions.map((option) =>
            <button key={option.id} role="tab" aria-selected={layer === option.id} className={layer === option.id ? 'active' : ''} onClick={() => setLayer(option.id)}>{option.label}</button>)}</div>
            <span className="map-coordinate">GRID REF. NX–{String(state.tick % 999).padStart(3, '0')}</span>
          </div>
          <div className="map-stage"><CityCanvas state={state} layer={layer} selectedDistrict={district} onSelectDistrict={setDistrict} />
            <div className="map-overlay top-left"><span>⌖</span> POPULATION IN MOTION</div><div className="map-overlay top-right"><i /> {layer.toUpperCase()} LAYER</div>
            <div className="map-overlay bottom-left">ACTIVE AGENTS <b>{state.metrics.activeTrips}</b><i>·</i> NETWORK NODES <b>96</b></div>
          </div>
          <div className="map-legend"><div className="legend-items"><span><i className="legend-dot car" />Private vehicle</span><span><i className="legend-dot transit" />Transit rider</span><span><i className="legend-dot walk" />Pedestrian</span><span><i className="legend-line" />Transit corridor</span></div><span className="legend-note">ILLUSTRATIVE CITY MODEL · NOT GEOGRAPHIC DATA</span></div>
        </section>
        <div className="lower-grid">
          <section className="panel district-panel"><div className="panel-heading compact-heading"><span><h2>A closer reading</h2><p>SELECT AN AREA ON THE MAP TO INSPECT</p></span><b className="small-live-tag">LIVE</b></div>
            <div className="district-content"><span className="district-symbol"><Building2 size={20} /></span><span className="district-main"><b>{district}</b><small>URBAN DISTRICT · MODEL ZONE</small></span>
              <span className="district-stat"><b>{zone.count}</b><small>BUSINESSES</small></span><span className="district-stat"><b>{zone.activity.toFixed(0)}<small>/100</small></b><small>ACTIVITY</small></span></div>
          </section>
          <section className="panel model-panel"><span className="model-panel-icon"><SlidersHorizontal size={18} /></span><span><b>Model assumptions</b><small>Deterministic agents · simplified grid · synthetic demand</small></span><a href="docs/MODEL.md" target="_blank" rel="noreferrer">Read model ↗</a></section>
        </div>
      </div>

      <aside className="side-column">
        <section className="panel control-panel"><div className="panel-heading control-heading"><div className="panel-title-group"><span className="panel-icon control-icon"><Activity size={17} /></span><span><h2>World controls</h2><p>CONTROL THE WORLD CLOCK</p></span></div><span className={'run-state ' + (running ? 'running' : '')}>{running ? 'LIVE' : 'PAUSED'}</span></div>
          <div className="primary-controls"><button className={'run-button ' + (running ? 'is-running' : '')} onClick={() => setRunning((v) => !v)}>{running ? <Pause size={16} /> : <Play size={16} fill="currentColor" />}{running ? 'Pause simulation' : 'Run simulation'}</button><button className="reset-button" onClick={reset} aria-label="Reset simulation"><RotateCcw size={16} /></button></div>
          <div className="control-meta"><span>SIMULATION SPEED</span><div className="speed-selector">{speeds.map((n) => <button key={n} className={speed === n ? 'active' : ''} onClick={() => setSpeed(n)}>{n}×</button>)}</div></div>
          <div className="control-meta scenario-meta"><span>POLICY SCENARIO</span><label className="scenario-select-wrap"><select value={scenarioId} onChange={(e) => loadScenario(e.target.value)} aria-label="Select a policy scenario">{SCENARIOS.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}{scenarioId === 'custom' && <option value="custom" disabled>Custom configuration</option>}</select><ChevronDown size={14} /></label></div>
          <div className="scenario-summary"><i /> CURRENT CONFIGURATION <b>{selectedScenario?.name.toUpperCase() ?? 'CUSTOM CONFIGURATION'}</b></div>
        </section>

        <section className="panel intervention-panel" id="interventions"><div className="panel-heading intervention-heading"><div className="panel-title-group"><span className="panel-icon policy-icon"><Waypoints size={17} /></span><span><h2>Rewrite the rules</h2><p>CHANGE THE SYSTEM PARAMETERS</p></span></div></div>
          <div className="budget-strip"><span className="budget-symbol"><Wallet size={15} /></span><span className="budget-copy"><small>REMAINING CAPITAL</small><b>$ {state.budget.toFixed(1)}B <i>/ $48.0B</i></b></span><span className="budget-track"><i style={{ width: (state.budget / 48 * 100) + '%' }} /></span></div>
          <div className="intervention-list">{interventions.map((item) => {
            const policy = INTERVENTIONS[item.id];
            const active = implemented.has(item.id);
            const affordable = state.budget >= policy.cost;
            return <article className={'intervention-row ' + (active ? 'implemented' : '')} key={item.id}>
              <span className="intervention-symbol">{item.icon}</span><span className="intervention-copy"><span className="intervention-tags">{item.tag}{active && <b><Check size={10} /> ACTIVE</b>}</span><strong>{policy.name}</strong><p>{policy.description}</p><small className="intervention-cost">$ {policy.cost.toFixed(1)}B IMPLEMENTATION</small></span>
              <button className="implement-button" disabled={active || !affordable} onClick={() => applyPolicy(item.id)} aria-label={'Implement ' + policy.name}>{active ? <Check size={15} /> : '+'}</button>
            </article>;
          })}</div>
          <div className="intervention-footnote">Policy changes influence agent decisions and model indicators over subsequent simulation steps.</div>
        </section>

        <section className="panel compare-panel"><div className="compare-copy"><span className="compare-symbol"><GitCompareArrows size={17} /></span><span><b>Run the parallel worlds</b><small>Compare four policy futures across eight starting worlds.</small></span></div>
          <button className="compare-button" onClick={() => setResults(runScenarioEnsemble(8, 180))}>Run 8 × 4 worlds <span>↗</span></button>
        </section>
      </aside></section>

      <section className="reading-room" id="readings">
        <div className="reading-heading">
          <div><span>02 — A RUNNING READOUT</span><h2>Four signals.<br /><em>One moving system.</em></h2></div>
          <p>Live outputs from the Meridian model. These are illustrative indices, not measured conditions in a real city.</p>
        </div>
        <div className="metrics-grid" aria-label="City performance indicators">
          <Metric label="TRAFFIC PRESSURE" value={state.metrics.traffic} unit="/ 100" icon={<CarFront size={16} />} history={history.map((x) => x.traffic)} inverse />
          <Metric label="AVERAGE JOURNEY" value={state.metrics.commute} unit="MIN" icon={<Clock3 size={16} />} history={history.map((x) => x.commute)} inverse />
          <Metric label="AIR QUALITY INDEX" value={state.metrics.airQuality} unit="/ 100" icon={<Leaf size={16} />} history={history.map((x) => x.airQuality)} />
          <Metric label="LIVABILITY INDEX" value={state.metrics.livability} unit="/ 100" icon={<Users size={16} />} history={history.map((x) => x.livability)} />
        </div>
      </section>

      <section className="bottom-section">
        <section className="panel events-panel"><div className="panel-heading compact-heading"><span><h2>Field observations</h2><p>SIMULATION TELEMETRY · MOST RECENT FIRST</p></span><b className="event-count">{state.events.length} EVENTS</b></div>
          <div className="events-list">{state.events.slice(0, 4).map((event) => <EventItem event={event} key={event.id + '-' + event.tick} />)}</div>
        </section>
        <section className="panel activity-summary"><div className="panel-heading compact-heading"><span><h2>Movement, by mode</h2><p>LIVE AGENT DISTRIBUTION</p></span><b className="small-live-tag">{state.metrics.activeTrips} TRIPS</b></div>
          <div className="activity-metrics"><span><CarFront size={15} /><b>{state.metrics.carShare.toFixed(0)}%</b><small>CAR MODE</small></span><span><Footprints size={15} /><b>{walkShare.toFixed(0)}%</b><small>WALK MODE</small></span><span><TrainFront size={15} /><b>{transitShare.toFixed(0)}%</b><small>TRANSIT</small></span></div>
          <div className="mode-bar"><i className="mode-car" style={{ width: state.metrics.carShare + '%' }} /><i className="mode-walk" style={{ width: walkShare + '%' }} /><i className="mode-transit" style={{ width: transitShare + '%' }} /></div>
        </section>
      </section>
      <div id="research"><ResearchStudio state={state} onRestoreState={(next) => { setRunning(false); setState(next); setHistory([next.metrics]); setScenarioId('custom'); setResults(null); }} /></div>
      <footer className="app-footer"><span>© 2026 NEXUS SIMULATION LAB</span><span>MODEL BUILD 2.0.0 <i>·</i> OPEN GEOGRAPHIC DATA <i>·</i> LOCAL-FIRST WORKSPACE</span><span>BUILT FOR EXPERIMENTATION</span></footer>
    </main>
    {results && <Modal results={results} close={() => setResults(null)} />}
  </div>;
}
