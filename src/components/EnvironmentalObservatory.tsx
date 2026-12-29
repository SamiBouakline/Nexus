import { useCallback, useEffect, useMemo, useState } from 'react';
import { Activity, CloudSun, Database, Download, RefreshCw, ThermometerSun, Wind, Trees } from 'lucide-react';
import type { GeoDataset } from '../geography/openstreetmap';
import { boundsIntersectToronto } from '../geography/reference-sources';
import type { EnvironmentalSourceProvenance } from '../research/provenance';
import './research-data.css';

interface Props { dataset: GeoDataset | null; onSourcesChange?: (sources: EnvironmentalSourceProvenance[]) => void; }

interface ProviderSeries {
  time?: string[];
  [key: string]: unknown;
}
interface ProviderCurrent { [key: string]: unknown; time?: string; }
interface EnvironmentalResponse {
  schema: string;
  retrievedAt: string;
  location: { requestedLatitude: number; requestedLongitude: number };
  weather: null | {
    source: string; sourceUrl: string; classification: string;
    modelCoordinates?: { latitude?: number; longitude?: number };
    timezone?: string; current?: ProviderCurrent | null; hourly?: ProviderSeries | null; units?: Record<string, string>;
  };
  airQuality: null | {
    source: string; sourceUrl: string; classification: string; nominalResolution: string;
    modelCoordinates?: { latitude?: number; longitude?: number };
    timezone?: string; current?: ProviderCurrent | null; hourly?: ProviderSeries | null; units?: Record<string, string>;
  };
  partialFailures: string[];
  limitations: string[];
}

interface CanopyResponse {
  schema: string;
  source: { name: string; sourceUrl: string; serviceUrl: string; licence: string; sourceLastRefreshed: string; methodology: string };
  retrievedAt: string;
  studyBounds: GeoDataset['bounds'];
  complete: boolean;
  featureCount: number;
  mappedTreeAreaSquareMeters: number;
  mappedTreeAreaSquareKilometers: number;
  studyBoundsAreaSquareMeters: number;
  mappedTreeFootprintFractionPercent: number | null;
  latestFeatureGeometryMaintenance: string | null;
  limitations: string[];
}

interface SampleRecord {
  metric: string;
  value: number;
  unit: string;
  latitude: number;
  longitude: number;
  observedAt: string;
  stationId: string;
  qualityFlag: string;
}
interface SampleSummary { metric: string; unit: string; count: number; mean: number; min: number; max: number; }

function parseCsv(input: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [], field = '', quoted = false;
  const text = input.replace(/^\uFEFF/, '');
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { field += '"'; i++; }
      else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"' && field.length === 0) quoted = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field); field = '';
      if (row.some((value) => value.trim())) rows.push(row);
      row = [];
    } else field += c;
    if (rows.length > 250_000) throw new Error('Environmental sample file exceeds 250,000 rows.');
  }
  if (quoted) throw new Error('CSV contains an unterminated quoted field.');
  row.push(field);
  if (row.some((value) => value.trim())) rows.push(row);
  return rows;
}

function parseSamples(input: string): SampleRecord[] {
  const rows = parseCsv(input);
  if (rows.length < 2) throw new Error('CSV must contain a header and at least one sample row.');
  const headers = rows[0].map((v) => v.trim().toLowerCase().replace(/[ -]+/g, '_'));
  const index = (...names: string[]) => headers.findIndex((h) => names.includes(h));
  const metricIndex = index('metric', 'variable', 'indicator', 'parameter');
  const valueIndex = index('value', 'measurement', 'reading', 'mean_value');
  const unitIndex = index('unit', 'units');
  const latIndex = index('latitude', 'lat');
  const lonIndex = index('longitude', 'lon', 'lng');
  if ([metricIndex, valueIndex, unitIndex, latIndex, lonIndex].some((v) => v < 0)) {
    throw new Error('Required columns: metric, value, unit, latitude, longitude. Optional: observed_at, station_id, quality_flag.');
  }
  const timeIndex = index('observed_at', 'timestamp', 'time', 'date');
  const stationIndex = index('station_id', 'station', 'site_id', 'sensor_id');
  const qualityIndex = index('quality_flag', 'quality', 'status');
  return rows.slice(1).map((cells, i) => {
    const metric = (cells[metricIndex] ?? '').trim();
    const unit = (cells[unitIndex] ?? '').trim();
    const value = Number(cells[valueIndex]);
    const latitude = Number(cells[latIndex]);
    const longitude = Number(cells[lonIndex]);
    if (!metric || !unit || !Number.isFinite(value) ||
      !Number.isFinite(latitude) || Math.abs(latitude) > 90 ||
      !Number.isFinite(longitude) || Math.abs(longitude) > 180) {
      throw new Error('Invalid metric, value, unit or WGS84 coordinates on CSV row ' + (i + 2) + '.');
    }
    return {
      metric, value, unit, latitude, longitude,
      observedAt: timeIndex >= 0 ? (cells[timeIndex] ?? '').trim() : '',
      stationId: stationIndex >= 0 ? (cells[stationIndex] ?? '').trim() : '',
      qualityFlag: qualityIndex >= 0 ? (cells[qualityIndex] ?? '').trim() : '',
    };
  });
}

function summarizeSamples(records: SampleRecord[]): SampleSummary[] {
  const groups = new Map<string, SampleRecord[]>();
  for (const record of records) {
    const key = record.metric + '\u0000' + record.unit;
    const group = groups.get(key) ?? [];
    group.push(record);
    groups.set(key, group);
  }
  return [...groups.values()].map((group) => {
    const aggregate = group.reduce((summary, item) => ({
      sum: summary.sum + item.value,
      min: Math.min(summary.min, item.value),
      max: Math.max(summary.max, item.value),
    }), { sum: 0, min: Infinity, max: -Infinity });
    return {
      metric: group[0].metric, unit: group[0].unit, count: group.length,
      mean: aggregate.sum / group.length,
      min: aggregate.min,
      max: aggregate.max,
    };
  }).sort((a, b) => a.metric.localeCompare(b.metric));
}

function display(value: unknown, unit = ''): string {
  return typeof value === 'number' && Number.isFinite(value) ? value.toFixed(1) + unit : '—';
}

function downloadJson(name: string, value: unknown) {
  const blob = new Blob([JSON.stringify(value, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url; anchor.download = name; anchor.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1200);
}

export function EnvironmentalObservatory({ dataset, onSourcesChange }: Props) {
  const [response, setResponse] = useState<EnvironmentalResponse | null>(null);
  const [busy, setBusy] = useState(false);
  const [canopy, setCanopy] = useState<CanopyResponse | null>(null);
  const [canopyBusy, setCanopyBusy] = useState(false);
  const [canopyError, setCanopyError] = useState('');
  const [error, setError] = useState('');
  const [samples, setSamples] = useState<SampleRecord[]>([]);
  const [sampleSource, setSampleSource] = useState('');
  const [sampleSha256, setSampleSha256] = useState('');
  const [sampleUrl, setSampleUrl] = useState('');
  const [sampleLicence, setSampleLicence] = useState('');
  const [sampleDate, setSampleDate] = useState('');
  const [sampleError, setSampleError] = useState('');

  const inAreaSamples = useMemo(() => dataset ? samples.filter((sample) =>
    sample.latitude >= dataset.bounds.south && sample.latitude <= dataset.bounds.north &&
    sample.longitude >= dataset.bounds.west && sample.longitude <= dataset.bounds.east,
  ) : samples, [samples, dataset]);
  const summaries = useMemo(() => summarizeSamples(inAreaSamples), [inAreaSamples]);

  useEffect(() => {
    let active = true;
    const fingerprint = async (value: unknown) => {
      if (!globalThis.crypto?.subtle) return 'unavailable';
      const bytes = new TextEncoder().encode(JSON.stringify(value));
      const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
      return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
    };
    const publish = async () => {
      const sources: EnvironmentalSourceProvenance[] = [];
      if (response) {
        sources.push({
          name: 'Open-Meteo Forecast + CAMS Air Quality',
          sourceUrl: 'https://open-meteo.com/en/docs',
          licence: 'CC BY 4.0 (attribute Open-Meteo and upstream data providers)',
          asOfDate: response.retrievedAt.slice(0, 10),
          retrievedAt: response.retrievedAt,
          sha256: await fingerprint(response),
          recordCount: 1,
          metrics: ['temperature_2m', 'apparent_temperature', 'relative_humidity_2m', 'wind_speed_10m', 'pm2_5', 'pm10', 'european_aqi'],
        });
      }
      if (canopy) {
        sources.push({
          name: canopy.source.name,
          sourceUrl: canopy.source.sourceUrl,
          licence: canopy.source.licence,
          asOfDate: canopy.source.sourceLastRefreshed,
          retrievedAt: canopy.retrievedAt,
          sha256: await fingerprint(canopy),
          recordCount: canopy.featureCount,
          metrics: ['mapped_treed_area_m2', 'mapped_treed_footprint_fraction_percent'],
        });
      }
      if (samples.length) {
        sources.push({
          name: sampleSource || 'Imported environmental measurement CSV',
          sourceUrl: sampleUrl,
          licence: sampleLicence,
          asOfDate: sampleDate,
          retrievedAt: new Date().toISOString(),
          sha256: sampleSha256 || await fingerprint(samples),
          recordCount: samples.length,
          metrics: [...new Set(samples.map((sample) => sample.metric))].sort(),
        });
      }
      if (active) onSourcesChange?.(sources);
    };
    void publish();
    return () => { active = false; };
  }, [response, canopy, samples, sampleSource, sampleUrl, sampleLicence, sampleDate, sampleSha256, onSourcesChange]);

  const refresh = useCallback(async () => {
    if (!dataset || busy) return;
    setBusy(true); setError('');
    try {
      const params = new URLSearchParams({ lat: String(dataset.center.lat), lon: String(dataset.center.lon) });
      const result = await fetch('/api/environment/observations?' + params.toString(), { headers: { Accept: 'application/json' } });
      const payload = await result.json() as EnvironmentalResponse & { error?: string };
      if (!result.ok) throw new Error(payload.error || 'Environmental data request failed.');
      setResponse(payload);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not retrieve environmental data.');
    } finally { setBusy(false); }
  }, [dataset, busy]);

  useEffect(() => {
    setResponse(null); setError('');
    setCanopy(null); setCanopyError('');
  }, [dataset?.center.lat, dataset?.center.lon, dataset?.bounds.west, dataset?.bounds.south, dataset?.bounds.east, dataset?.bounds.north]);

  const loadTorontoCanopy = async () => {
    if (!dataset || !boundsIntersectToronto(dataset.bounds) || canopyBusy) return;
    setCanopyBusy(true);
    setCanopyError('');
    try {
      const params = new URLSearchParams({
        west: String(dataset.bounds.west),
        south: String(dataset.bounds.south),
        east: String(dataset.bounds.east),
        north: String(dataset.bounds.north),
      });
      const result = await fetch('/api/environment/toronto-canopy?' + params.toString(), {
        headers: { Accept: 'application/json' },
      });
      const payload = await result.json() as CanopyResponse & { error?: string };
      if (!result.ok) throw new Error(payload.error || 'Municipal canopy request failed.');
      setCanopy(payload);
    } catch (cause) {
      setCanopyError(cause instanceof Error ? cause.message : 'Could not retrieve the municipal treed-area layer.');
    } finally {
      setCanopyBusy(false);
    }
  };

  const importSamples = async (file?: File) => {
    if (!file) return;
    setSampleError('');
    try {
      if (file.size > 25 * 1024 * 1024) throw new Error('Environmental CSV exceeds the 25 MB import limit.');
      const buffer = await file.arrayBuffer();
      const records = parseSamples(new TextDecoder().decode(buffer));
      if (!globalThis.crypto?.subtle) throw new Error('SHA-256 is unavailable; the source cannot be fingerprinted for provenance.');
      const digest = await globalThis.crypto.subtle.digest('SHA-256', buffer);
      const hash = [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
      setSamples(records);
      setSampleSource(file.name);
      setSampleSha256(hash);
    } catch (cause) {
      setSamples([]);
      setSampleSha256('');
      setSampleError(cause instanceof Error ? cause.message : 'Could not parse environmental measurements.');
    }
  };

  const weather = response?.weather?.current ?? null;
  const air = response?.airQuality?.current ?? null;

  return <section className="research-data-panel">
    <div className="research-data-heading">
      <span className="research-data-icon"><CloudSun size={17} /></span>
      <div><span>FIELD DATA / 01</span><h3>Environmental observatory</h3><p>Model-grid conditions plus independent measurement imports.</p></div>
      <button className="research-data-action" disabled={!dataset || busy} onClick={() => void refresh()}><RefreshCw size={13} className={busy ? 'research-spin' : ''} /> {busy ? 'FETCHING' : response ? 'REFRESH' : 'LOAD DATA'}</button>
    </div>
    {!dataset ? <p className="research-data-empty">Load a real neighbourhood to retrieve location-specific environmental data.</p> : <>
      <div className="research-data-location">{dataset.place} · CENTROID {dataset.center.lat.toFixed(4)}, {dataset.center.lon.toFixed(4)}</div>
      {error && <p className="research-data-error" role="alert">{error}</p>}
      {response && <>
        <div className="research-data-grid">
          <div className="research-data-metric"><span><ThermometerSun size={13} /> AIR TEMPERATURE</span><b>{display(weather?.temperature_2m, ' °C')}</b><small>2 m above ground</small></div>
          <div className="research-data-metric"><span><Activity size={13} /> FEELS LIKE</span><b>{display(weather?.apparent_temperature, ' °C')}</b><small>Model apparent temperature</small></div>
          <div className="research-data-metric"><span><Wind size={13} /> RELATIVE HUMIDITY</span><b>{display(weather?.relative_humidity_2m, '%')}</b><small>{display(weather?.wind_speed_10m, ' km/h')} wind</small></div>
          <div className="research-data-metric"><span><Activity size={13} /> PM2.5</span><b>{display(air?.pm2_5, ' μg/m³')}</b><small>Gridded atmospheric model</small></div>
          <div className="research-data-metric"><span><Activity size={13} /> PM10</span><b>{display(air?.pm10, ' μg/m³')}</b><small>Gridded atmospheric model</small></div>
          <div className="research-data-metric"><span><Activity size={13} /> EUROPEAN AQI</span><b>{display(air?.european_aqi)}</b><small>Index is not a concentration</small></div>
        </div>
        <div className="research-data-provenance">
          <span>RETRIEVED {new Date(response.retrievedAt).toLocaleString()}</span>
          <span>WEATHER: {response.weather?.modelCoordinates ? response.weather.modelCoordinates.latitude?.toFixed(3) + ', ' + response.weather.modelCoordinates.longitude?.toFixed(3) : 'UNAVAILABLE'}</span>
          <span>AIR: {response.airQuality?.nominalResolution ?? 'UNAVAILABLE'}</span>
        </div>
        {response.partialFailures.map((item) => <p className="research-data-caveat" key={item}>{item}</p>)}
        <div className="research-data-actions">
          <button onClick={() => downloadJson('nexus-environmental-model-data.json', response)}><Download size={13} /> EXPORT PROVIDER RESPONSE</button>
          <a href="https://open-meteo.com/en/docs" target="_blank" rel="noreferrer">WEATHER SOURCE ↗</a>
          <a href="https://open-meteo.com/en/docs/air-quality-api" target="_blank" rel="noreferrer">AIR QUALITY SOURCE ↗</a>
        </div>
        <p className="research-data-caveat">Important: weather is gridded numerical-model output; CAMS air quality is a gridded atmospheric-composition estimate (approximately 11 km Europe / 45 km global). Neither should be called a street sensor reading. These endpoints do not measure surface heat-island temperature or tree-canopy percentage.</p>
      </>}
    </>}
    <div className="research-data-divider" />
    <div className="research-data-subheading"><Trees size={15} /><div><b>Municipal treed-area footprint</b><small>TORONTO · HISTORICAL AERIAL / LIDAR POLYGONS</small></div></div>
    <p className="research-data-description">A municipal polygon inventory is available for Toronto study areas. NEXUS clips tree-area polygons to the active study bounds and estimates the mapped footprint. The source is historical and is not a current tree-canopy census.</p>
    {!dataset ? <p className="research-data-empty">Load a geographic study area first.</p> : !boundsIntersectToronto(dataset.bounds) ?
      <p className="research-data-empty">The Toronto treed-area source does not cover this study boundary. Import a local municipal canopy layer or georeferenced raster samples for another city.</p> :
      <div className="research-data-actions">
        <button onClick={() => void loadTorontoCanopy()} disabled={canopyBusy}>
          <RefreshCw size={13} className={canopyBusy ? 'research-spin' : ''} />
          {canopyBusy ? 'LOADING MUNICIPAL LAYER' : canopy ? 'REFRESH HISTORICAL SOURCE' : 'LOAD TORONTO TREED AREA'}
        </button>
        <a href="https://open.toronto.ca/dataset/topographic-mapping-treed-area/" target="_blank" rel="noreferrer">CITY SOURCE & METADATA ↗</a>
      </div>}
    {canopyError && <p className="research-data-error" role="alert">{canopyError}</p>}
    {canopy && <>
      <div className="research-data-grid">
        <div className="research-data-metric"><span><Trees size={13} /> MAPPED TREE AREA</span><b>{canopy.mappedTreeAreaSquareKilometers.toFixed(3)} km²</b><small>{canopy.featureCount.toLocaleString()} clipped treed-area polygons</small></div>
        <div className="research-data-metric"><span><Activity size={13} /> BOUNDING-AREA FRACTION</span><b>{canopy.mappedTreeFootprintFractionPercent === null ? '—' : canopy.mappedTreeFootprintFractionPercent.toFixed(1) + '%'}</b><small>Mapped footprint / rectangular study bounds</small></div>
        <div className="research-data-metric"><span><Database size={13} /> SOURCE VINTAGE</span><b>{canopy.source.sourceLastRefreshed}</b><small>{canopy.complete ? 'Feature query complete' : 'Partial result · lower bound only'}</small></div>
      </div>
      <div className="research-data-provenance">
        <span>RETRIEVED {new Date(canopy.retrievedAt).toLocaleString()}</span>
        <span>LICENCE: {canopy.source.licence}</span>
        <span>METHOD: {canopy.source.methodology}</span>
      </div>
      {canopy.limitations.map((item) => <p className="research-data-caveat" key={item}>{item}</p>)}
      <div className="research-data-actions"><button onClick={() => downloadJson('nexus-toronto-treed-area.json', canopy)}><Download size={13} /> EXPORT CANOPY OBSERVATION</button></div>
    </>}
    <div className="research-data-divider" />
    <div className="research-data-subheading"><Database size={15} /><div><b>Independent environmental measurements</b><small>CSV POINT SAMPLES · HEAT · CANOPY · POLLUTION · WEATHER</small></div></div>
    <p className="research-data-description">Import municipal or scientific point samples, including raster-to-point exports. Each row must contain metric, value, unit, latitude and longitude. Optional timestamp, station and quality fields are retained.</p>
    <label className="research-data-upload">IMPORT MEASUREMENT CSV<input type="file" accept=".csv,text/csv" onChange={(event) => { void importSamples(event.currentTarget.files?.[0]); event.currentTarget.value = ''; }} /></label>
    {sampleError && <p className="research-data-error" role="alert">{sampleError}</p>}
    {samples.length > 0 && <>
      <div className="research-data-source-meta">
        <label>SOURCE NAME<input value={sampleSource} onChange={(event) => setSampleSource(event.target.value)} /></label>
        <label>DATASET URL<input value={sampleUrl} onChange={(event) => setSampleUrl(event.target.value)} placeholder="https://…" /></label>
        <label>LICENCE<input value={sampleLicence} onChange={(event) => setSampleLicence(event.target.value)} placeholder="Dataset licence" /></label>
        <label>AS-OF DATE<input type="date" value={sampleDate} onChange={(event) => setSampleDate(event.target.value)} /></label>
      </div>
      <p className="research-data-description">{samples.length.toLocaleString()} imported records · {inAreaSamples.length.toLocaleString()} inside current study bounds · {(samples.length - inAreaSamples.length).toLocaleString()} outside. Summary statistics below use only samples within the active study boundary.</p>
      <div className="research-data-sample-summary">{summaries.map((item) => <div key={item.metric + item.unit}><b>{item.metric}</b><strong>{item.mean.toFixed(2)} <small>{item.unit}</small></strong><span>{item.count.toLocaleString()} samples · {item.min.toFixed(1)}–{item.max.toFixed(1)}</span></div>)}</div>
      <div className="research-data-actions"><button onClick={() => downloadJson('nexus-environmental-samples.json', {
        schema: 'nexus-observed-environmental-samples/1.0', source: { name: sampleSource, url: sampleUrl, licence: sampleLicence, asOfDate: sampleDate, importedAt: new Date().toISOString() },
        studyArea: dataset ? { place: dataset.place, bounds: dataset.bounds } : null,
        records: samples.map((sample) => ({
          ...sample,
          withinActiveStudyBounds: dataset ? (
            sample.latitude >= dataset.bounds.south && sample.latitude <= dataset.bounds.north &&
            sample.longitude >= dataset.bounds.west && sample.longitude <= dataset.bounds.east
          ) : null,
        })),
        summary: summaries,
        note: 'These records are user-imported source data. NEXUS validates coordinate/value structure but does not independently certify the source measurement method or quality.',
      })}><Download size={13} /> EXPORT MEASUREMENT RECORD</button></div>
    </>}
  </section>;
}
