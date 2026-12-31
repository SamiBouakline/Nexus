import { useEffect, useMemo, useState } from 'react';
import { Activity, AlertTriangle, CloudSun, Database, Download, Leaf, Thermometer, Upload, Wind } from 'lucide-react';
import type { GeoDataset } from '../geography/openstreetmap';
import { parseEnvironmentalCsv, summarizeEnvironmentalObservations } from '../geography/environment-observations';
import type { EnvironmentalObservation } from '../geography/environment-observations';

interface Props { dataset: GeoDataset | null; }
interface TorontoTreeResponse {
  available: boolean;
  fetchedAt?: string;
  treedAreaPolygons?: { intersectingFeatureCount: number; geometryType: string } | null;
  treePoints?: { intersectingFeatureCount: number; geometryType: string } | null;
  source?: {
    publisher: string;
    licence: string;
    interpretation: string;
    limitations: string;
    dataPortal: string;
    treePointPortal: string;
  };
  warnings?: string[];
  error?: string;
  reason?: string;
}

interface ProviderPayload {
  fetchedAt?: string;
  weather?: { current?: Record<string, unknown>; current_units?: Record<string, string> } | null;
  airQuality?: { current?: Record<string, unknown>; current_units?: Record<string, string> } | null;
  provenance?: {
    weather?: { provider: string; interpretation: string; attribution: string; url: string } | null;
    airQuality?: { provider: string; interpretation: string; attribution: string; url: string } | null;
  };
  warnings?: string[];
  error?: string;
}

const ENVIRONMENT_CSV_TEMPLATE = 'id,variable,value,unit,latitude,longitude,observed_at,source,basis,source_url,licence\\n';

const labels: Record<string, string> = {
  air_temperature_2m: 'Air temperature (2 m)',
  apparent_temperature: 'Apparent temperature',
  land_surface_temperature: 'Land-surface temperature',
  pm2_5: 'PM2.5',
  pm10: 'PM10',
  nitrogen_dioxide: 'Nitrogen dioxide',
  ozone: 'Ozone',
  tree_canopy_percent: 'Tree canopy cover',
};

function downloadJson(name: string, value: unknown) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(value, null, 2)], { type: 'application/json' }));
  const anchor = document.createElement('a');
  anchor.href = url; anchor.download = name; anchor.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function valueLine(record: Record<string, unknown> | undefined, units: Record<string, string> | undefined, key: string) {
  const value = record?.[key];
  return typeof value === 'number' && Number.isFinite(value)
    ? value.toFixed(1) + (units?.[key] ? ' ' + units[key] : '')
    : '—';
}

export function EnvironmentObservationsPanel({ dataset }: Props) {
  const [provider, setProvider] = useState<ProviderPayload | null>(null);
  const [municipalTrees, setMunicipalTrees] = useState<TorontoTreeResponse | null>(null);
  const [providerState, setProviderState] = useState<'idle' | 'loading' | 'ready' | 'unavailable'>('idle');
  const [observations, setObservations] = useState<EnvironmentalObservation[]>([]);
  const [importError, setImportError] = useState('');
  const [importStatus, setImportStatus] = useState('');

  useEffect(() => {
    if (!dataset) { setProvider(null); setProviderState('idle'); return; }
    const controller = new AbortController();
    setProviderState('loading');
    const query = new URLSearchParams({ lat: String(dataset.center.lat), lon: String(dataset.center.lon) });
    fetch('/api/environment/observations?' + query.toString(), { signal: controller.signal })
      .then(async (response) => {
        const body = await response.json() as ProviderPayload;
        if (!response.ok) throw new Error(body.error || 'Environmental data provider returned an error.');
        return body;
      })
      .then((body) => { setProvider(body); setProviderState('ready'); })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        setProvider({ error: error instanceof Error ? error.message : 'Environmental data is unavailable.' });
        setProviderState('unavailable');
      });
    return () => controller.abort();
  }, [dataset?.center?.lat, dataset?.center?.lon, dataset?.place]);

  useEffect(() => {
    if (!dataset) { setMunicipalTrees(null); return; }
    const controller = new AbortController();
    const query = new URLSearchParams({
      west: String(dataset.bounds.west), south: String(dataset.bounds.south),
      east: String(dataset.bounds.east), north: String(dataset.bounds.north),
    });
    fetch('/api/environment/toronto-trees?' + query.toString(), { signal: controller.signal })
      .then(async (response) => {
        const body = await response.json() as TorontoTreeResponse;
        if (!response.ok) throw new Error(body.error || 'Municipal tree inventory query failed.');
        return body;
      })
      .then((body) => { if (!controller.signal.aborted) setMunicipalTrees(body); })
      .catch((error: unknown) => {
        if (!controller.signal.aborted) setMunicipalTrees({ available: false, error: error instanceof Error ? error.message : 'Municipal tree data unavailable.' });
      });
    return () => controller.abort();
  }, [dataset?.bounds?.west, dataset?.bounds?.south, dataset?.bounds?.east, dataset?.bounds?.north, dataset?.place]);

  const inArea = useMemo(() => observations.filter((item) => dataset &&
    item.longitude >= dataset.bounds.west && item.longitude <= dataset.bounds.east &&
    item.latitude >= dataset.bounds.south && item.latitude <= dataset.bounds.north), [observations, dataset]);
  const summaries = useMemo(() => summarizeEnvironmentalObservations(inArea), [inArea]);

  const downloadTemplate = () => {
    const url = URL.createObjectURL(new Blob([ENVIRONMENT_CSV_TEMPLATE], { type: 'text/csv' }));
    const anchor = document.createElement('a'); anchor.href = url; anchor.download = 'nexus-environment-observation-template.csv'; anchor.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const importFile = async (file?: File) => {
    if (!file) return;
    setImportError(''); setImportStatus('');
    try {
      const parsed = parseEnvironmentalCsv(await file.text());
      setObservations(parsed);
      setImportStatus(parsed.length.toLocaleString() + ' environmental point observations imported; ' +
        parsed.filter((item) => item.basis === 'instrument-observed').length.toLocaleString() + ' labelled as instrument-observed.');
    } catch (error) {
      setObservations([]);
      setImportError(error instanceof Error ? error.message : 'Could not import this environmental CSV.');
    }
  };

  const weatherCurrent = provider?.weather?.current;
  const weatherUnits = provider?.weather?.current_units;
  const airCurrent = provider?.airQuality?.current;
  const airUnits = provider?.airQuality?.current_units;

  return <section className="panel environment-observations-panel" aria-labelledby="environment-observations-title">
    <div className="research-panel-head">
      <span className="research-head-icon"><CloudSun size={17} /></span>
      <span><b id="environment-observations-title">Environmental observations</b><small>WEATHER MODELS · AIR QUALITY · IMPORTED CANOPY / SENSOR DATA</small></span>
      <span className={'environment-data-status ' + providerState}>{providerState === 'ready' ? 'PROVIDER DATA' : providerState === 'loading' ? 'LOADING' : providerState === 'unavailable' ? 'UNAVAILABLE' : 'NO STUDY AREA'}</span>
    </div>
    {!dataset ? <p className="research-method-note">Load a geographic study area to query weather and air-quality grid products for its centre point.</p> : <>
      <div className="environment-observations-grid">
        <article><Thermometer size={15} /><small>2 M AIR TEMPERATURE</small><b>{valueLine(weatherCurrent, weatherUnits, 'temperature_2m')}</b><span>Modelled current condition</span></article>
        <article><Activity size={15} /><small>APPARENT TEMPERATURE</small><b>{valueLine(weatherCurrent, weatherUnits, 'apparent_temperature')}</b><span>Model-derived thermal index</span></article>
        <article><Wind size={15} /><small>PM2.5</small><b>{valueLine(airCurrent, airUnits, 'pm2_5')}</b><span>CAMS air-quality model</span></article>
        <article><Wind size={15} /><small>US AQI</small><b>{valueLine(airCurrent, airUnits, 'us_aqi')}</b><span>Model-derived index</span></article>
      </div>
      {provider?.error && <p className="environment-observations-warning"><AlertTriangle size={14} /> {provider.error}</p>}
      {municipalTrees?.available && municipalTrees.source && <div className="toronto-tree-inventory">
        <div className="toronto-tree-inventory-head"><b>Toronto municipal treed-area inventory</b><small>TOPographic feature service · Open Government Licence - Toronto</small></div>
        <div className="toronto-tree-metrics">
          <span><b>{municipalTrees.treedAreaPolygons?.intersectingFeatureCount?.toLocaleString() ?? '—'}</b><small>TREED-AREA POLYGONS</small></span>
          <span><b>{municipalTrees.treePoints?.intersectingFeatureCount?.toLocaleString() ?? '—'}</b><small>TREE POINT FEATURES</small></span>
        </div>
        <p>{municipalTrees.source.interpretation}</p>
        <small>{municipalTrees.source.limitations}</small>
        <div className="toronto-tree-links"><a href={municipalTrees.source.dataPortal} target="_blank" rel="noreferrer">Treed-area dataset</a><a href={municipalTrees.source.treePointPortal} target="_blank" rel="noreferrer">Tree-point dataset</a></div>
        {municipalTrees.fetchedAt && <small>Queried {new Date(municipalTrees.fetchedAt).toLocaleString()} · counts intersecting the active bounding envelope, not a canopy coverage percentage.</small>}
      </div>}
      {municipalTrees?.error && <p className="environment-observations-warning">{municipalTrees.error}</p>}
      {provider?.warnings?.map((warning) => <p className="environment-observations-warning" key={warning}>{warning}</p>)}
      <div className="environment-provenance">
        <span><b>Weather:</b> {provider?.provenance?.weather?.interpretation ?? 'No provider payload yet.'}</span>
        <span><b>Air quality:</b> {provider?.provenance?.airQuality?.interpretation ?? 'No provider payload yet.'}</span>
        {provider?.fetchedAt && <small>Retrieved {new Date(provider.fetchedAt).toLocaleString()} · nearest provider grid cells at {dataset.center.lat.toFixed(4)}, {dataset.center.lon.toFixed(4)}</small>}
      </div>
    </>}
    <div className="environment-observations-import">
      <div><b>Independent environmental measurements</b><small>Import municipal canopy inventory points, land-surface temperature samples or instrument records.</small></div>
      <button className="workspace-secondary-action" onClick={downloadTemplate}><Download size={14} /> CSV schema</button>
      <label className="workspace-secondary-action"><Upload size={14} /> Import CSV<input type="file" accept=".csv,text/csv" onChange={(event) => { void importFile(event.currentTarget.files?.[0]); event.currentTarget.value = ''; }} /></label>
    </div>
    {importError && <p className="research-error">{importError}</p>}
    {importStatus && <p className="environment-observations-success"><Database size={13} /> {importStatus}</p>}
    {summaries.length > 0 && <>
      <div className="environment-measurement-table">
        {summaries.map((summary) => <div key={summary.variable}>
          <span><b>{labels[summary.variable] ?? summary.variable}</b><small>{summary.count.toLocaleString()} records · {summary.basis.join(', ')}</small></span>
          <strong>{summary.mean.toFixed(2)} {summary.unit}</strong>
          <small>Range {summary.minimum.toFixed(2)}–{summary.maximum.toFixed(2)} · {summary.sources.join(', ')}</small>
        </div>)}
      </div>
      <div className="environment-export-row">
        <span>{inArea.length.toLocaleString()} observations inside active study bounds · {observations.length - inArea.length} outside</span>
        <button className="subtle-action" onClick={() => downloadJson('nexus-environment-observations.json', {
          schema: 'nexus-environment-observations/1.0', studyArea: dataset?.place,
          studyBounds: dataset?.bounds, provider, observations: inArea,
          note: 'Provider model data and user-imported measurements are retained as separate evidence classes.',
        })}><Download size={13} /> Export observation audit</button>
      </div>
    </>}
    <p className="research-method-note"><Leaf size={14} /> Open-Meteo weather and CAMS air-quality outputs are model products, not direct local sensor readings. Canopy and land-surface-temperature values must be supplied from an independent dataset; the OSM green-space morphology proxy is not relabelled as measured canopy.</p>
  </section>;
}
