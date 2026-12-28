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

  return <div className="app-shell atlas-application">
    <header className="topbar atlas-topbar">
      <a className="brand-lockup atlas-brand" href="#" aria-label="NEXUS home"><span className="atlas-monogram">N<span>×</span></span><span><b className="brand-name">NEXUS <i>/</i> URBAN SYSTEMS</b><small className="brand-caption">AN EXPERIMENTAL FIELD ATLAS</small></span></a>
      <nav className="atlas-nav" aria-label="Main navigation"><a href="#atlas"><span>01</span> ATLAS</a><a href="#readings"><span>02</span> READOUT</a><a href="#interventions"><span>03</span> POLICY</a><a href="#research"><span>04</span> FIELDWORK</a></nav>
      <div className="atlas-top-meta"><span className="atlas-live-dot" /> <span>LOCAL MODEL</span><i /> <span>REV. 04</span></div>
    </header>
    <main className="main-content atlas-main">
      <aside className="folio-rail" aria-label="Atlas index">
        <div className="folio-index">NX<br /><b>001</b></div><div className="folio-rule" />
        <a href="#atlas"><b>01</b><span>MAP</span></a><a href="#readings"><b>02</b><span>DATA</span></a><a href="#interventions"><b>03</b><span>POLICY</span></a><a href="#research"><b>04</b><span>LAB</span></a>
        <div className="folio-bottom">FIELD ATLAS<br />2026</div>
      </aside>
      <div className="atlas-page">
        <section className="specimen-header">
          <div className="specimen-title"><div className="specimen-kicker"><span>FIELD STUDY 001</span><i /> A SYNTHETIC CITY, OPEN TO EXPERIMENT</div>
            <h1>How a city <em>moves.</em></h1><p>Change a rule. Follow its consequences. NEXUS makes urban systems legible as something you can question, test and reshape.</p></div>
          <aside className="specimen-card"><div className="specimen-card-top"><span>THE SPECIMEN</span><span>01 / 04</span></div><div className="specimen-city">MERIDIAN<span>°</span></div>
            <div className="specimen-card-bottom"><span><small>MODEL CLOCK</small><b>DAY {String(Math.floor(state.tick / 120) + 1).padStart(2, '0')} · {clock}</b></span><span><small>ITERATION</small><b>T+{String(state.tick).padStart(4, '0')}</b></span></div></aside>
        </section>
        <section className="map-workbench" id="atlas">
          <div className="map-table">
            <div className="map-table-head"><div className="map-table-title"><span>FIG. 01</span><b>Movement field / Meridian</b><small>96 NODES · 5 DISTRICTS · SYNTHETIC NETWORK</small></div>
              <div className="map-table-actions"><div className="layer-tabs" role="tablist" aria-label="Map layers">{layerOptions.map((option) => <button key={option.id} role="tab" aria-selected={layer === option.id} className={layer === option.id ? 'active' : ''} onClick={() => setLayer(option.id)}>{option.label}</button>)}</div><button className="export-button" onClick={exportState}><Download size={13} /> EXPORT</button></div>
            </div>
            <div className="map-stage atlas-map-stage"><CityCanvas state={state} layer={layer} selectedDistrict={district} onSelectDistrict={setDistrict} />
              <div className="map-overlay top-left"><span>⌖</span> {district.toUpperCase()}</div><div className="map-overlay top-right"><i /> {layer.toUpperCase()} / LAYER</div>
              <div className="map-overlay bottom-left">ACTIVE AGENTS <b>{state.metrics.activeTrips}</b><i>·</i> NETWORK NODES <b>96</b></div><div className="map-crosshair" aria-hidden="true">+</div><div className="map-north" aria-hidden="true">N ↑</div>
            </div>
            <div className="map-table-foot"><div className="legend-items"><span><i className="legend-dot car" /> PRIVATE VEHICLE</span><span><i className="legend-dot transit" /> TRANSIT RIDER</span><span><i className="legend-dot walk" /> PEDESTRIAN</span><span><i className="legend-line" /> TRANSIT CORRIDOR</span></div><span className="map-coordinate">GRID NX–{String(state.tick % 999).padStart(3, '0')}</span></div>
          </div>
          <aside className="instrument-stack">
            <section className="instrument-clock"><div className="instrument-heading"><span>CONTROL / 01</span><b className={'instrument-state ' + (running ? 'is-live' : '')}>{running ? 'RUNNING' : 'ON HOLD'}</b></div>
              <div className="instrument-clock-title">World clock</div><div className="instrument-clock-readout"><strong>{clock}</strong><span>DAY {String(Math.floor(state.tick / 120) + 1).padStart(2, '0')}</span></div>
              <div className="primary-controls"><button className={'run-button ' + (running ? 'is-running' : '')} onClick={() => setRunning((v) => !v)}>{running ? <Pause size={15} /> : <Play size={15} fill="currentColor" />}{running ? 'Pause the world' : 'Advance the world'}</button><button className="reset-button" onClick={reset} aria-label="Reset simulation"><RotateCcw size={15} /></button></div>
              <div className="instrument-field"><span>TIME SCALE</span><div className="speed-selector">{speeds.map((n) => <button key={n} className={speed === n ? 'active' : ''} onClick={() => setSpeed(n)}>{n}×</button>)}</div></div>
              <label className="instrument-select"><span>STARTING CONDITION</span><span className="scenario-select-wrap"><select value={scenarioId} onChange={(e) => loadScenario(e.target.value)} aria-label="Select a policy scenario">{SCENARIOS.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}{scenarioId === 'custom' && <option value="custom" disabled>Custom configuration</option>}</select><ChevronDown size={13} /></span></label>
              <div className="instrument-current"><i /> {selectedScenario?.name ?? 'Custom configuration'}</div>
            </section>
            <section className="policy-ledger" id="interventions"><div className="instrument-heading"><span>INTERVENTION LEDGER / 02</span><span>FISCAL INPUT</span></div>
              <div className="ledger-budget"><span>AVAILABLE CAPITAL</span><b>$ {state.budget.toFixed(1)}<small> B</small></b><div className="budget-track"><i style={{ width: (state.budget / 48 * 100) + '%' }} /></div></div>
              <div className="ledger-list">{interventions.map((item, index) => { const policy = INTERVENTIONS[item.id]; const active = implemented.has(item.id); const affordable = state.budget >= policy.cost;
                return <article className={'ledger-row ' + (active ? 'is-active' : '')} key={item.id}><span className="ledger-index">0{index + 1}</span><span className="ledger-copy"><strong>{policy.name}</strong><small>{item.tag} · {'$'}{policy.cost.toFixed(1)}B</small></span><button className="ledger-add" disabled={active || !affordable} onClick={() => applyPolicy(item.id)} aria-label={'Implement ' + policy.name}>{active ? <Check size={13} /> : '+'}</button></article>;
              })}</div><p className="ledger-note">Policy changes alter agent decisions over subsequent simulation steps.</p>
            </section>
            <button className="parallel-run" onClick={() => setResults(runScenarioEnsemble(8, 180))}><span><small>EXPERIMENT / 03</small><b>Open parallel futures</b><i>4 portfolios × 8 starting worlds</i></span><span className="parallel-arrow">↗</span></button>
          </aside>
        </section>
        <section className="district-ribbon">
          <div className="district-ribbon-label"><span>SELECTED AREA</span><b>{district}</b><small>CLICK A DISTRICT ON THE MAP</small></div>
          <div className="district-ribbon-stat"><strong>{zone.count}</strong><span>BUSINESSES</span></div><div className="district-ribbon-stat"><strong>{zone.activity.toFixed(0)}<small>/100</small></strong><span>ECONOMIC ACTIVITY</span></div>
          <div className="district-ribbon-note"><SlidersHorizontal size={15} /><span><b>Model boundary</b> Meridian is a synthetic grid. Results are exploratory, not calibrated forecasts.</span><a href="docs/MODEL.md" target="_blank" rel="noreferrer">READ METHODS ↗</a></div>
        </section>
        <section className="reading-room" id="readings"><div className="reading-heading"><div><span>02 — THE RUNNING READOUT</span><h2>Four signals.<br /><em>One moving system.</em></h2></div><p>Live model outputs. Illustrative indices, not measured conditions in a real city.</p></div>
          <div className="metrics-grid" aria-label="City performance indicators"><Metric label="TRAFFIC PRESSURE" value={state.metrics.traffic} unit="/ 100" icon={<CarFront size={16} />} history={history.map((x) => x.traffic)} inverse /><Metric label="AVERAGE JOURNEY" value={state.metrics.commute} unit="MIN" icon={<Clock3 size={16} />} history={history.map((x) => x.commute)} inverse /><Metric label="AIR QUALITY INDEX" value={state.metrics.airQuality} unit="/ 100" icon={<Leaf size={16} />} history={history.map((x) => x.airQuality)} /><Metric label="LIVABILITY INDEX" value={state.metrics.livability} unit="/ 100" icon={<Users size={16} />} history={history.map((x) => x.livability)} /></div>
        </section>
        <section className="dispatch-deck">
          <section className="dispatch-ledger"><div className="dispatch-title"><span>03 — WORLD DISPATCHES</span><b>Recent activity / simulation telemetry</b></div><div className="dispatch-list">{state.events.slice(0, 5).map((event) => <EventItem event={event} key={event.id + '-' + event.tick} />)}</div></section>
          <section className="mode-instrument"><div className="dispatch-title"><span>04 — MODE SPLIT</span><b>How the city travels</b></div>
            <div className="mode-big-values"><span><b>{state.metrics.carShare.toFixed(0)}<small>%</small></b><i>CAR</i></span><span><b>{walkShare.toFixed(0)}<small>%</small></b><i>WALK</i></span><span><b>{transitShare.toFixed(0)}<small>%</small></b><i>TRANSIT</i></span></div>
            <div className="mode-bar"><i className="mode-car" style={{ width: state.metrics.carShare + '%' }} /><i className="mode-walk" style={{ width: walkShare + '%' }} /><i className="mode-transit" style={{ width: transitShare + '%' }} /></div><small className="mode-method">SHARE OF ACTIVE AGENTS · CURRENT TICK</small>
          </section>
        </section>
        <div id="research"><ResearchStudio state={state} onRestoreState={(next) => { setRunning(false); setState(next); setHistory([next.metrics]); setScenarioId('custom'); setResults(null); }} /></div>
        <footer className="app-footer"><span>© 2026 NEXUS / URBAN SYSTEMS LAB</span><span>OPEN GEOGRAPHIC DATA <i>·</i> LOCAL-FIRST WORKSPACE <i>·</i> SYNTHETIC MODEL</span><span>FIELD STUDY 001 / MERIDIAN</span></footer>
      </div>
    </main>
    {results && <Modal results={results} close={() => setResults(null)} />}
  </div>;
}
