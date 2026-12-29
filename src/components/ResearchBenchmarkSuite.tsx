import { useMemo, useState } from 'react';
import { Activity, ArrowDownToLine, Database, FileCheck2, RefreshCw, Upload } from 'lucide-react';
import type { GeoDataset } from '../geography/openstreetmap';
import type { AccessibilityAnalysis } from '../geography/accessibility';
import { parseFacilityReferenceCsv, parseAccessObservationCsv, compareFacilityInventory, compareAccessObservations } from '../geography/validation';
import type { FacilityReferenceRecord, AccessObservationRecord } from '../geography/validation';
import { boundsIntersectToronto, fetchTorontoParkFacilities, TORONTO_PARKS_FACILITIES_SOURCE } from '../geography/reference-sources';
import './research-data.css';

interface Props { dataset: GeoDataset | null; accessibility: AccessibilityAnalysis | null; }

interface TravelPair { id: string; observedMinutes: number; modelMinutes: number; }
interface TravelSummary { count: number; mae: number; rmse: number; bias: number; }
const TRAVEL_TEMPLATE = 'id,observed_minutes,model_minutes,mode\ntrip-001,18.5,20.1,transit\n';

function csvRows(text: string): string[][] {
  const rows: string[][] = []; let row: string[] = []; let cell = ''; let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') quoted = false; else cell += c;
    } else if (c === '"' && !cell) quoted = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(cell); cell = '';
      if (row.some((v) => v.trim())) rows.push(row); row = [];
    } else cell += c;
  }
  row.push(cell); if (row.some((v) => v.trim())) rows.push(row);
  if (quoted) throw new Error('The travel-time CSV contains an unfinished quoted field.');
  return rows;
}

function parseTravelTimes(text: string): TravelPair[] {
  const rows = csvRows(text);
  if (rows.length < 2) throw new Error('Add at least one observed/model travel-time pair.');
  const headers = rows[0].map((v) => v.trim().toLowerCase());
  const obs = headers.indexOf('observed_minutes');
  const model = headers.indexOf('model_minutes');
  const id = headers.indexOf('id');
  if (obs < 0 || model < 0) throw new Error('Travel-time template requires observed_minutes and model_minutes columns.');
  const records = rows.slice(1).map((r, i) => {
    const observedMinutes = Number(r[obs]), modelMinutes = Number(r[model]);
    if (!Number.isFinite(observedMinutes) || observedMinutes < 0 || observedMinutes > 600 ||
        !Number.isFinite(modelMinutes) || modelMinutes < 0 || modelMinutes > 600) {
      throw new Error('Invalid travel-time pair on CSV row ' + (i + 2) + '.');
    }
    return { id: id >= 0 ? (r[id] || 'pair-' + (i + 1)) : 'pair-' + (i + 1), observedMinutes, modelMinutes };
  });
  if (records.length > 100_000) throw new Error('Travel-time benchmark exceeds 100,000 pairs.');
  return records;
}

function summarize(pairs: TravelPair[]): TravelSummary | null {
  if (!pairs.length) return null;
  const errors = pairs.map((p) => p.modelMinutes - p.observedMinutes);
  return {
    count: pairs.length,
    mae: errors.reduce((s, v) => s + Math.abs(v), 0) / errors.length,
    rmse: Math.sqrt(errors.reduce((s, v) => s + v * v, 0) / errors.length),
    bias: errors.reduce((s, v) => s + v, 0) / errors.length,
  };
}

function download(name: string, value: unknown) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(value, null, 2)], { type: 'application/json' }));
  const a = document.createElement('a'); a.href = url; a.download = name; a.click(); URL.revokeObjectURL(url);
}

export function ResearchBenchmarkSuite({ dataset, accessibility }: Props) {
  const [facilityRows, setFacilityRows] = useState<FacilityReferenceRecord[] | null>(null);
  const [facilitySource, setFacilitySource] = useState<Record<string, string> | null>(null);
  const [facilityBusy, setFacilityBusy] = useState(false);
  const [facilityError, setFacilityError] = useState('');
  const [walkingRows, setWalkingRows] = useState<AccessObservationRecord[] | null>(null);
  const [walkingName, setWalkingName] = useState('');
  const [travelRows, setTravelRows] = useState<TravelPair[]>([]);
  const [travelSource, setTravelSource] = useState('');
  const [travelError, setTravelError] = useState('');
  const [benchmarkAsOf, setBenchmarkAsOf] = useState('');
  const [benchmarkLicence, setBenchmarkLicence] = useState('');

  const facilityResult = useMemo(() => dataset && facilityRows ? compareFacilityInventory(dataset, facilityRows, 100) : null, [dataset, facilityRows]);
  const walkingResult = useMemo(() => accessibility && walkingRows ? compareAccessObservations(accessibility, walkingRows, 150) : null, [accessibility, walkingRows]);
  const travelResult = useMemo(() => summarize(travelRows), [travelRows]);

  const loadToronto = async () => {
    if (!dataset) return;
    setFacilityBusy(true); setFacilityError('');
    try {
      const result = await fetchTorontoParkFacilities(dataset.bounds);
      setFacilityRows(result.records);
      setFacilitySource({
        name: TORONTO_PARKS_FACILITIES_SOURCE.name,
        url: TORONTO_PARKS_FACILITIES_SOURCE.datasetUrl,
        licence: TORONTO_PARKS_FACILITIES_SOURCE.licence,
        asOfDate: TORONTO_PARKS_FACILITIES_SOURCE.asOfDate,
        importedAt: new Date().toISOString(),
      });
    } catch (cause) { setFacilityError(cause instanceof Error ? cause.message : 'Could not retrieve the municipal inventory.'); }
    finally { setFacilityBusy(false); }
  };

  const importFacilityCsv = async (file?: File) => {
    if (!file) return;
    try {
      const parsed = parseFacilityReferenceCsv(await file.text());
      setFacilityRows(parsed.records);
      setFacilitySource({ name: file.name, url: '', licence: '', asOfDate: '', importedAt: new Date().toISOString() });
      setFacilityError(parsed.warnings.join(' '));
    } catch (cause) { setFacilityError(cause instanceof Error ? cause.message : 'Could not parse facility inventory.'); }
  };

  const importWalking = async (file?: File) => {
    if (!file) return;
    try { setWalkingRows(parseAccessObservationCsv(await file.text()).records); setWalkingName(file.name); }
    catch (cause) { setFacilityError(cause instanceof Error ? cause.message : 'Could not parse measured walking times.'); }
  };

  const importTravel = async (file?: File) => {
    if (!file) return;
    setTravelError('');
    try { setTravelRows(parseTravelTimes(await file.text())); setTravelSource(file.name); }
    catch (cause) { setTravelError(cause instanceof Error ? cause.message : 'Could not parse travel-time observations.'); }
  };

  const report = {
    schema: 'nexus-city-benchmark/1.0',
    generatedAt: new Date().toISOString(),
    studyArea: dataset?.place ?? null,
    studyBounds: dataset?.bounds ?? null,
    benchmarkMetadata: { asOfDate: benchmarkAsOf, licence: benchmarkLicence },
    sourceRecords: { facility: facilitySource, measuredWalkingFile: walkingName, measuredTravelTimeFile: travelSource },
    fingerprints: {
      osmImportTime: dataset?.loadedAt ?? null,
      facilitySource: facilitySource?.url ?? facilitySource?.name ?? null,
      accessibilityGeneratedAt: accessibility?.generatedAt ?? null,
    },
    results: { facilityInventory: facilityResult, measuredWalkingTimes: walkingResult, observedTravelTimes: travelResult },
    methodology: [
      'Facility precision/recall is conditional on the selected municipal inventory, date, service definition and 100 m matching tolerance.',
      'Walking-time validation compares independent point observations with nearest accessibility grid samples; repeated grid cells may be reused.',
      'Observed travel-time rows compare user-supplied model_minutes and observed_minutes. NEXUS checks metric integrity but does not independently verify trip identity, time window, service conditions or measurement provenance.',
      'Do not compare cities unless their benchmark geography, feature definitions, source dates, sampling design, units and matching methods are harmonised.',
    ],
  };

  return <section className="research-data-panel">
    <div className="research-data-heading">
      <span className="research-data-icon"><FileCheck2 size={17} /></span>
      <div><span>EMPIRICAL METHODS / 02</span><h3>Repeatable city benchmark suite</h3><p>Independent inventories, measured access times and observed travel-time pairs.</p></div>
      <button className="research-data-action" disabled={!dataset} onClick={() => void loadToronto()}><RefreshCw size={13} className={facilityBusy ? 'research-spin' : ''} /> {facilityBusy ? 'LOADING' : 'TORONTO INVENTORY'}</button>
    </div>
    {!dataset ? <p className="research-data-empty">Import a city extract to create a benchmark.</p> : <>
      <div className="research-data-location">{dataset.place} · OSM loaded {new Date(dataset.loadedAt).toLocaleDateString()}</div>
      <div className="research-data-benchmark-grid">
        <div><b>01 / MUNICIPAL INVENTORY</b><p>Toronto's independent Parks and Recreation Facilities inventory is available when the study bounds intersect Toronto. Other municipalities can be loaded from CSV in this benchmark suite or the existing validation lab.</p>
          {dataset && !boundsIntersectToronto(dataset.bounds) && <small>TORONTO SOURCE DOES NOT COVER THIS STUDY AREA</small>}
          <label className="research-data-upload"><Upload size={13} /> IMPORT FACILITY CSV<input type="file" accept=".csv,text/csv" onChange={(e) => { void importFacilityCsv(e.currentTarget.files?.[0]); e.currentTarget.value = ''; }} /></label>
          {facilityResult && <div className="research-data-score"><strong>F1 {facilityResult.f1 === null ? '—' : (facilityResult.f1 * 100).toFixed(1) + '%'}</strong><span>Precision {facilityResult.precision === null ? '—' : (facilityResult.precision * 100).toFixed(1) + '%'} · Recall {facilityResult.recall === null ? '—' : (facilityResult.recall * 100).toFixed(1) + '%'}</span><small>{facilityResult.matched} matches · {facilityResult.falsePositives} FP · {facilityResult.falseNegatives} FN</small></div>}
        </div>
        <div><b>02 / OBSERVED WALKING TIMES</b><p>Use independently timed trips to local facilities. The current grid validation reports MAE, RMSE and bias against the mapped walking network.</p>
          <label className="research-data-upload"><Upload size={13} /> IMPORT WALKING CSV<input type="file" accept=".csv,text/csv" onChange={(e) => { void importWalking(e.currentTarget.files?.[0]); e.currentTarget.value = ''; }} /></label>
          {walkingResult && <div className="research-data-score"><strong>MAE {walkingResult.maeMinutes === null ? '—' : walkingResult.maeMinutes.toFixed(2) + ' min'}</strong><span>RMSE {walkingResult.rmseMinutes === null ? '—' : walkingResult.rmseMinutes.toFixed(2)} · bias {walkingResult.meanBiasMinutes === null ? '—' : walkingResult.meanBiasMinutes.toFixed(2)}</span><small>{walkingResult.matched} matched · {walkingResult.observationsOutsideArea} outside · {walkingResult.noModelRoute} unmodelled</small></div>}
        </div>
        <div><b>03 / OBSERVED TRANSPORT TIMES</b><p>Import paired measured and modelled transit or road travel-time samples. Keep mode, period, sample design and provenance with the file.</p>
          <label className="research-data-upload"><Upload size={13} /> IMPORT TRAVEL-TIME CSV<input type="file" accept=".csv,text/csv" onChange={(e) => { void importTravel(e.currentTarget.files?.[0]); e.currentTarget.value = ''; }} /></label>
          {travelResult && <div className="research-data-score"><strong>MAE {travelResult.mae.toFixed(2)} min</strong><span>RMSE {travelResult.rmse.toFixed(2)} · bias {travelResult.bias.toFixed(2)}</span><small>{travelResult.count.toLocaleString()} paired trips · model − observed</small></div>}
          <button className="research-data-template" onClick={() => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([TRAVEL_TEMPLATE], { type: 'text/csv' })); a.download = 'nexus-observed-travel-times-template.csv'; a.click(); }}>DOWNLOAD CSV TEMPLATE</button>
        </div>
      </div>
      <div className="research-data-source-meta">
        <label>BENCHMARK AS-OF DATE<input type="date" value={benchmarkAsOf} onChange={(e) => setBenchmarkAsOf(e.target.value)} /></label>
        <label>DATASET LICENCE<input value={benchmarkLicence} onChange={(e) => setBenchmarkLicence(e.target.value)} placeholder="Licence / attribution" /></label>
      </div>
      {facilityError && <p className="research-data-error">{facilityError}</p>}
      {travelError && <p className="research-data-error">{travelError}</p>}
      <button className="research-data-export-full" onClick={() => download('nexus-city-benchmark-' + dataset.place.toLowerCase().replace(/[^a-z0-9]+/g, '-') + '.json', report)} disabled={!facilityResult && !walkingResult && !travelResult}><ArrowDownToLine size={13} /> EXPORT REPRODUCIBLE BENCHMARK REPORT</button>
      <p className="research-data-caveat">No benchmark score is considered ground truth on its own. Compare municipalities only after harmonising coverage, time period, coordinate systems, class definitions, trip periods and measurement protocols. The supplied travel-time pairs are evaluated as observed, not generated by the app.</p>
    </>}
  </section>;
}
