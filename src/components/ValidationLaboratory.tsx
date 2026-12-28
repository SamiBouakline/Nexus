import { useMemo, useState } from 'react';
import { ArrowDownToLine, ClipboardCheck, Database, FileSpreadsheet, Info, Target, Upload } from 'lucide-react';
import type { AccessibilityAnalysis } from '../geography/accessibility';
import type { GeoDataset } from '../geography/openstreetmap';
import {
  compareAccessObservations,
  compareFacilityInventory,
  parseAccessObservationCsv,
  parseFacilityReferenceCsv,
} from '../geography/validation';
import type {
  AccessObservationRecord,
  FacilityReferenceRecord,
} from '../geography/validation';
import './validation-lab.css';

interface Props {
  dataset: GeoDataset | null;
  accessibility: AccessibilityAnalysis | null;
}

interface SourceMetadata {
  name: string;
  url: string;
  licence: string;
  asOfDate: string;
  fileName: string;
  importedAt: string;
}

function saveFile(name: string, content: string, type: string) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = name;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1200);
}

function slug(value: string) {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'study-area';
}

function pct(value: number | null) {
  return value === null ? '—' : (value * 100).toFixed(1) + '%';
}

function number(value: number | null, digits = 1, suffix = '') {
  return value === null ? '—' : value.toFixed(digits) + suffix;
}

const FACILITY_TEMPLATE = 'id,name,latitude,longitude,category\n';
const ACCESS_TEMPLATE = 'id,name,latitude,longitude,category,observed_minutes\n';

export function ValidationLaboratory({ dataset, accessibility }: Props) {
  const [facilityRows, setFacilityRows] = useState<FacilityReferenceRecord[] | null>(null);
  const [accessRows, setAccessRows] = useState<AccessObservationRecord[] | null>(null);
  const [facilitySourceName, setFacilitySourceName] = useState('');
  const [facilitySourceUrl, setFacilitySourceUrl] = useState('');
  const [facilityLicence, setFacilityLicence] = useState('');
  const [facilityAsOfDate, setFacilityAsOfDate] = useState('');
  const [accessSourceName, setAccessSourceName] = useState('');
  const [accessSourceUrl, setAccessSourceUrl] = useState('');
  const [accessLicence, setAccessLicence] = useState('');
  const [accessAsOfDate, setAccessAsOfDate] = useState('');
  const [facilitySource, setFacilitySource] = useState<SourceMetadata | null>(null);
  const [accessSource, setAccessSource] = useState<SourceMetadata | null>(null);
  const [facilityError, setFacilityError] = useState('');
  const [accessError, setAccessError] = useState('');
  const [facilityStatus, setFacilityStatus] = useState('');
  const [accessStatus, setAccessStatus] = useState('');
  const [facilityTolerance, setFacilityTolerance] = useState(100);
  const [accessTolerance, setAccessTolerance] = useState(150);

  const facilityResult = useMemo(
    () => dataset && facilityRows ? compareFacilityInventory(dataset, facilityRows, facilityTolerance) : null,
    [dataset, facilityRows, facilityTolerance],
  );
  const accessResult = useMemo(
    () => accessibility && accessRows ? compareAccessObservations(accessibility, accessRows, accessTolerance) : null,
    [accessibility, accessRows, accessTolerance],
  );

  const importFacilityFile = async (file?: File) => {
    if (!file) return;
    setFacilityError('');
    setFacilityStatus('');
    try {
      const parsed = parseFacilityReferenceCsv(await file.text());
      setFacilityRows(parsed.records);
      setFacilitySource({
        name: facilitySourceName.trim() || file.name,
        url: facilitySourceUrl.trim(),
        licence: facilityLicence.trim(),
        asOfDate: facilityAsOfDate,
        fileName: file.name,
        importedAt: new Date().toISOString(),
      });
      setFacilityStatus(parsed.records.length.toLocaleString() + ' reference facilities imported. The comparison uses only records inside the current NEXUS study boundary.');
    } catch (error) {
      setFacilityRows(null);
      setFacilitySource(null);
      setFacilityError(error instanceof Error ? error.message : 'Could not read this facility inventory CSV.');
    }
  };

  const importAccessFile = async (file?: File) => {
    if (!file) return;
    setAccessError('');
    setAccessStatus('');
    try {
      const parsed = parseAccessObservationCsv(await file.text());
      setAccessRows(parsed.records);
      setAccessSource({
        name: accessSourceName.trim() || file.name,
        url: accessSourceUrl.trim(),
        licence: accessLicence.trim(),
        asOfDate: accessAsOfDate,
        fileName: file.name,
        importedAt: new Date().toISOString(),
      });
      setAccessStatus(parsed.records.length.toLocaleString() + ' observed walking-time records imported. Records outside the grid coverage or without a comparable model route are reported separately.');
    } catch (error) {
      setAccessRows(null);
      setAccessSource(null);
      setAccessError(error instanceof Error ? error.message : 'Could not read this walking-time CSV.');
    }
  };

  const exportFacilityReport = () => {
    if (!dataset || !facilityResult || !facilitySource) return;
    saveFile('nexus-facility-validation-' + slug(dataset.place) + '.json', JSON.stringify({
      schema: 'nexus-validation/facility-inventory/1.0',
      project: 'NEXUS',
      studyArea: dataset.place,
      studyBounds: dataset.bounds,
      referenceSource: facilitySource,
      referenceAttribution: 'Confirm and retain the source dataset licence and attribution with this export.',
      osmSource: dataset.source ?? 'OpenStreetMap via Overpass API',
      osmImportedAt: dataset.loadedAt,
      result: facilityResult,
      methodology: [
        'Reference and OSM facilities are compared only within the imported study-area bounding box.',
        'Categories must match the NEXUS canonical service taxonomy.',
        'Candidate pairs are matched category-by-category using greedy global nearest-first one-to-one matching within the selected tolerance.',
        'Precision and recall describe agreement with this supplied reference inventory; they do not prove either source is complete or error-free.',
        'Results depend on differences in source date, feature definitions, facility granularity, licensing and geographic coverage.',
      ],
    }, null, 2), 'application/json');
  };

  const exportAccessReport = () => {
    if (!accessibility || !accessResult || !accessSource) return;
    saveFile('nexus-access-validation-' + slug(accessibility.place) + '.json', JSON.stringify({
      schema: 'nexus-validation/walking-time/1.0',
      project: 'NEXUS',
      studyArea: accessibility.place,
      referenceSource: accessSource,
      referenceAttribution: 'Confirm and retain the source dataset licence and attribution with this export.',
      accessibilityAnalysis: {
        generatedAt: accessibility.generatedAt,
        walkingSpeedKph: accessibility.walkingSpeedKph,
        sampleSpacingM: accessibility.sampleSpacingM,
        maxSnapDistanceM: accessibility.maxSnapDistanceM,
        sampleMethod: accessibility.sampleMethod,
        networkMethod: accessibility.networkMethod,
      },
      result: accessResult,
      methodology: [
        'Each observed point is paired with its nearest accessibility grid-cell centre within the selected matching tolerance.',
        'Grid cells may be reused by multiple observations; this is a point-to-grid estimate comparison, not a one-to-one trip-path comparison.',
        'The model walking time uses NEXUS network distance and its declared constant walking-speed assumption.',
        'Only compare observations that represent the same origin, destination/service category, walking mode and time-period definition.',
        'MAE and RMSE summarize absolute disagreement; mean bias is model minus observed, so positive bias indicates overestimation.',
        'Correlation describes co-variation, not agreement or causal validity.',
      ],
    }, null, 2), 'application/json');
  };

  return <section className="validation-lab" aria-labelledby="validation-lab-title">
    <div className="validation-lab-header">
      <div>
        <span className="validation-kicker">05 / EMPIRICAL CHECKS · REFERENCE DATA REQUIRED</span>
        <h2 id="validation-lab-title">Validation <em>laboratory.</em></h2>
        <p>Compare mapped facilities and modelled walking access with independently sourced observations. NEXUS does not manufacture benchmark data; you provide the reference dataset and its provenance.</p>
      </div>
      <span className={'validation-ready-tag ' + (dataset ? 'is-ready' : '')}><i /> {dataset ? 'STUDY AREA LOADED' : 'AWAITING OSM STUDY AREA'}</span>
    </div>

    <div className="validation-source-directory">
      <div className="validation-source-heading"><Database size={15} /><span><b>REFERENCE DATA DISCOVERY</b><small>START WITH A MUNICIPAL OR GOVERNMENT SOURCE</small></span></div>
      <div className="validation-source-links">
        <a href="https://open.toronto.ca/catalogue/" target="_blank" rel="noreferrer">City of Toronto Open Data <span>↗</span></a>
        <a href="https://open.toronto.ca/catalogue/?owner_division=Parks+%26+Recreation" target="_blank" rel="noreferrer">Toronto parks & recreation datasets <span>↗</span></a>
        <a href="https://open.canada.ca/en/open-maps" target="_blank" rel="noreferrer">Canada Open Maps <span>↗</span></a>
      </div>
      <p>Look for point inventories with coordinates, update dates and a reusable licence. Toronto's catalogue includes mapped green-space and recreation-facility datasets; check each dataset's definition, coverage and licence before treating it as a benchmark.</p>
    </div>

    {!dataset && <div className="validation-prerequisite"><Info size={16} /><span>Load a neighbourhood in <b>01 / Geographic ingestion</b> first. Validation is limited to that imported study boundary.</span></div>}

    <div className="validation-panels">
      <article className="validation-card">
        <div className="validation-card-head">
          <span className="validation-index">A</span>
          <div><b>Facility inventory agreement</b><small>OSM FACILITIES ↔ INDEPENDENT POINT INVENTORY</small></div>
          <Target size={17} />
        </div>
        <p className="validation-card-copy">Check whether NEXUS finds the same mapped service locations as a municipal or institutional inventory, using category-aware one-to-one spatial matching.</p>

        <label className="validation-field">REFERENCE DATASET NAME
          <input value={facilitySourceName} onChange={(event) => setFacilitySourceName(event.target.value)} placeholder="e.g. City parks and recreation facilities" />
        </label>
        <label className="validation-field">SOURCE URL / CATALOGUE RECORD
          <input value={facilitySourceUrl} onChange={(event) => setFacilitySourceUrl(event.target.value)} placeholder="https://…" inputMode="url" />
        </label>
        <div className="validation-field-pair">
          <label className="validation-field">SOURCE AS-OF DATE<input type="date" value={facilityAsOfDate} onChange={(event) => setFacilityAsOfDate(event.target.value)} /></label>
          <label className="validation-field">DATA LICENCE<input value={facilityLicence} onChange={(event) => setFacilityLicence(event.target.value)} placeholder="e.g. Open Government Licence" /></label>
        </div>
        <label className="validation-upload">
          <Upload size={15} />
          <span><b>{facilitySource?.fileName ?? 'Import facility inventory CSV'}</b><small>latitude, longitude, category · up to 5,000 rows</small></span>
          <input type="file" accept=".csv,text/csv" disabled={!dataset} onChange={(event) => { void importFacilityFile(event.currentTarget.files?.[0]); event.currentTarget.value = ''; }} />
        </label>
        <div className="validation-template-row">
          <button type="button" onClick={() => saveFile('nexus-facility-reference-template.csv', FACILITY_TEMPLATE, 'text/csv;charset=utf-8')}><FileSpreadsheet size={12} /> Download CSV template</button>
          <label>MATCH RADIUS
            <select value={facilityTolerance} onChange={(event) => setFacilityTolerance(Number(event.target.value))}>
              <option value={50}>50 m</option><option value={100}>100 m</option><option value={250}>250 m</option><option value={500}>500 m</option>
            </select>
          </label>
        </div>
        {facilityError && <p className="validation-error" role="alert">{facilityError}</p>}
        {facilityStatus && <p className="validation-status" role="status">{facilityStatus}</p>}

        {facilityResult && facilitySource && <div className="validation-results">
          <div className="validation-result-title"><span><b>INVENTORY COMPARISON</b><small>{facilitySource.name} · {facilityResult.referenceWithinArea.toLocaleString()} reference records in area</small></span><button type="button" onClick={exportFacilityReport}><ArrowDownToLine size={12} /> REPORT JSON</button></div>
          <div className="validation-stat-grid">
            <div><small>PRECISION</small><b>{pct(facilityResult.precision)}</b><span>OSM matches / OSM inventory</span></div>
            <div><small>RECALL</small><b>{pct(facilityResult.recall)}</b><span>Reference records matched</span></div>
            <div><small>F1 AGREEMENT</small><b>{pct(facilityResult.f1)}</b><span>Harmonic mean of P and R</span></div>
            <div><small>MEDIAN OFFSET</small><b>{number(facilityResult.medianMatchDistanceM, 1, ' m')}</b><span>Matched point separation</span></div>
          </div>
          <div className="validation-count-strip">
            <span><b>{facilityResult.matched.toLocaleString()}</b><small>MATCHED PAIRS</small></span>
            <span><b>{facilityResult.falsePositives.toLocaleString()}</b><small>OSM-ONLY</small></span>
            <span><b>{facilityResult.falseNegatives.toLocaleString()}</b><small>REFERENCE-ONLY</small></span>
            <span><b>{facilityResult.referenceOutsideArea.toLocaleString()}</b><small>OUTSIDE AREA</small></span>
          </div>
          <div className="validation-table-scroll"><table className="validation-table"><thead><tr><th>Category</th><th>OSM</th><th>Reference</th><th>Matched</th><th>F1</th></tr></thead><tbody>
            {facilityResult.categories.filter((row) => row.referenceCount || row.osmCount).map((row) => <tr key={row.category}><td>{row.category}</td><td>{row.osmCount}</td><td>{row.referenceCount}</td><td>{row.matched}</td><td>{pct(row.f1)}</td></tr>)}
          </tbody></table></div>
          <p className="validation-caveat">“OSM-only” and “reference-only” mean unmatched records, not confirmed errors. Different source definitions, dates, site-versus-building granularity and incomplete inventories can all reduce agreement. Matching is greedy nearest-first, not a globally optimal assignment.</p>
        </div>}
        {!facilityRows && <div className="validation-empty"><ClipboardCheck size={20} /><span><b>No reference inventory loaded</b><small>Import an independently maintained point inventory to calculate agreement.</small></span></div>}
      </article>

      <article className="validation-card">
        <div className="validation-card-head">
          <span className="validation-index">B</span>
          <div><b>Walking-time error analysis</b><small>NETWORK MODEL ↔ OBSERVED WALKING TIMES</small></div>
          <FileSpreadsheet size={17} />
        </div>
        <p className="validation-card-copy">Compare NEXUS's estimated walk to the nearest mapped service with independently observed times for the same service category.</p>

        <label className="validation-field">REFERENCE DATASET NAME
          <input value={accessSourceName} onChange={(event) => setAccessSourceName(event.target.value)} placeholder="e.g. Field-audited walking times" />
        </label>
        <label className="validation-field">SOURCE URL / METHODS RECORD
          <input value={accessSourceUrl} onChange={(event) => setAccessSourceUrl(event.target.value)} placeholder="https://…" inputMode="url" />
        </label>
        <div className="validation-field-pair">
          <label className="validation-field">SOURCE AS-OF DATE<input type="date" value={accessAsOfDate} onChange={(event) => setAccessAsOfDate(event.target.value)} /></label>
          <label className="validation-field">DATA LICENCE<input value={accessLicence} onChange={(event) => setAccessLicence(event.target.value)} placeholder="e.g. Open Government Licence" /></label>
        </div>
        <label className="validation-upload">
          <Upload size={15} />
          <span><b>{accessSource?.fileName ?? 'Import observed walking-time CSV'}</b><small>latitude, longitude, category, observed_minutes · up to 5,000 rows</small></span>
          <input type="file" accept=".csv,text/csv" disabled={!accessibility} onChange={(event) => { void importAccessFile(event.currentTarget.files?.[0]); event.currentTarget.value = ''; }} />
        </label>
        <div className="validation-template-row">
          <button type="button" onClick={() => saveFile('nexus-walking-time-template.csv', ACCESS_TEMPLATE, 'text/csv;charset=utf-8')}><FileSpreadsheet size={12} /> Download CSV template</button>
          <label>GRID MATCH TOLERANCE
            <select value={accessTolerance} onChange={(event) => setAccessTolerance(Number(event.target.value))}>
              <option value={75}>75 m</option><option value={150}>150 m</option><option value={300}>300 m</option><option value={500}>500 m</option>
            </select>
          </label>
        </div>
        {accessError && <p className="validation-error" role="alert">{accessError}</p>}
        {accessStatus && <p className="validation-status" role="status">{accessStatus}</p>}
        {!accessibility && dataset && <p className="validation-waiting">The accessibility worker must finish before observed-time comparisons can run.</p>}

        {accessResult && accessSource && <div className="validation-results">
          <div className="validation-result-title"><span><b>OBSERVATION COMPARISON</b><small>{accessSource.name} · {accessResult.observationsWithinArea.toLocaleString()} observations in grid extent</small></span><button type="button" onClick={exportAccessReport}><ArrowDownToLine size={12} /> REPORT JSON</button></div>
          <div className="validation-stat-grid">
            <div><small>MEAN ABS. ERROR</small><b>{number(accessResult.maeMinutes, 2, ' min')}</b><span>Average |model − observed|</span></div>
            <div><small>ROOT MEAN SQ. ERROR</small><b>{number(accessResult.rmseMinutes, 2, ' min')}</b><span>Penalizes larger errors</span></div>
            <div><small>MEAN BIAS</small><b>{number(accessResult.meanBiasMinutes, 2, ' min')}</b><span>Positive = model overestimates</span></div>
            <div><small>PEARSON r</small><b>{number(accessResult.pearsonCorrelation, 2)}</b><span>Co-variation, not agreement</span></div>
          </div>
          <div className="validation-count-strip">
            <span><b>{accessResult.matched.toLocaleString()}</b><small>PAIRED OBSERVATIONS</small></span>
            <span><b>{accessResult.tooFarFromGrid.toLocaleString()}</b><small>OUTSIDE GRID TOL.</small></span>
            <span><b>{accessResult.noModelRoute.toLocaleString()}</b><small>NO MODEL ROUTE</small></span>
            <span><b>{accessResult.observationsOutsideArea.toLocaleString()}</b><small>OUTSIDE EXTENT</small></span>
          </div>
          {accessResult.pairs.length > 0 && <div className="validation-table-scroll"><table className="validation-table"><thead><tr><th>Observation</th><th>Category</th><th>Observed</th><th>Model</th><th>Error</th></tr></thead><tbody>
            {accessResult.pairs.slice(0, 12).map((pair) => <tr key={pair.observationId}><td>{pair.observationId}</td><td>{pair.category}</td><td>{pair.observedMinutes.toFixed(1)}m</td><td>{pair.modelMinutes.toFixed(1)}m</td><td className={pair.errorMinutes > 0 ? 'is-positive-error' : pair.errorMinutes < 0 ? 'is-negative-error' : ''}>{pair.errorMinutes > 0 ? '+' : ''}{pair.errorMinutes.toFixed(1)}m</td></tr>)}
          </tbody></table></div>}
          <p className="validation-caveat">Grid cells can be reused by multiple observations. Match tolerance is the distance from an observation to a grid-cell centre, not an error allowance for the route itself. Compare only datasets with the same origin/destination, walking mode, service definition and time-period assumptions.</p>
        </div>}
        {!accessRows && <div className="validation-empty"><Target size={20} /><span><b>No observed benchmark loaded</b><small>Upload measured walking times from a documented independent source. Do not treat simulated or model-derived values as observations.</small></span></div>}
      </article>
    </div>
    <div className="validation-method-footer">
      <Info size={15} />
      <p><b>Interpretation guardrail.</b> A high agreement score is conditional on the supplied reference data, chosen matching radius, shared boundary and category definitions. Record dataset versions, dates and licence terms; inspect unmatched examples; and never describe these comparisons as validation against ground truth unless the reference measurements justify that claim.</p>
    </div>
  </section>;
}
