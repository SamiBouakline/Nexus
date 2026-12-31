import { useEffect, useMemo, useRef, useState } from 'react';
import { Activity, AlertTriangle, ArrowDownToLine, CalendarDays, CheckCircle2, Clock3, Database, FileArchive, MapPinned, Route, TrainFront, Upload } from 'lucide-react';
import type { GeoDataset } from '../geography/openstreetmap';
import { describeTransitRouteType, formatGtfsClock } from '../geography/gtfs';
import type { TransitFeed, TransitJourney } from '../geography/gtfs';
import type { TransitRealtimeSnapshot } from '../geography/gtfs-realtime';
import { estimateTransitStopWalkingAccess } from '../geography/transit-walking';

interface Props { dataset: GeoDataset | null; feed: TransitFeed | null; onFeedChange: (feed: TransitFeed | null) => void; }

type WorkerReply =
  | { type: 'parsed'; feed: TransitFeed }
  | { type: 'journey'; journey: TransitJourney | null }
  | { type: 'hydrated' }
  | { type: 'error'; operation: 'parse' | 'journey'; message: string };

function localDateValue() {
  const now = new Date();
  const local = new Date(now.getTime() - now.getTimezoneOffset() * 60_000);
  return local.toISOString().slice(0, 10);
}

function slugify(value: string) {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'transit-study';
}

function downloadJson(name: string, payload: unknown) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' }));
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = name;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1200);
}

function TransitStopPicker({ label, stops, value, onChange }: {
  label: string;
  stops: TransitFeed['stops'];
  value: string;
  onChange: (next: string) => void;
}) {
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const selected = stops.find((stop) => stop.id === value);
  const options = useMemo(() => {
    const term = query.trim().toLocaleLowerCase();
    const matches = [];
    for (const stop of stops) {
      if (!term || stop.name.toLocaleLowerCase().includes(term) || stop.id.toLocaleLowerCase().includes(term)) {
        matches.push(stop);
        if (matches.length >= 30) break;
      }
    }
    return matches;
  }, [stops, query]);

  return <label className="transit-stop-picker">{label}
    <input
      role="combobox"
      aria-autocomplete="list"
      aria-expanded={open}
      aria-label={label}
      value={open ? query : selected ? selected.name + ' · ' + selected.id : ''}
      placeholder="Search stop name or ID…"
      onFocus={() => { setQuery(''); setOpen(true); }}
      onChange={(event) => { setQuery(event.target.value); setOpen(true); }}
      onKeyDown={(event) => {
        if (event.key === 'Escape') { setOpen(false); setQuery(''); }
        if (event.key === 'Enter' && options[0]) {
          event.preventDefault();
          onChange(options[0].id);
          setOpen(false);
          setQuery('');
        }
      }}
    />
    {open && <div className="transit-stop-options" role="listbox" aria-label={label + ' matches'}>
      {options.length ? options.map((stop) => <button type="button" role="option" aria-selected={stop.id === value}
        key={stop.id} onMouseDown={(event) => event.preventDefault()}
        onClick={() => { onChange(stop.id); setOpen(false); setQuery(''); }}>
        <span>{stop.name}</span><small>{stop.id}</small>
      </button>) : <p>No matching stops. Try a shorter search.</p>}
    </div>}
  </label>;
}

function TransitNetworkPreview({ feed, originId, destinationId }: {
  feed: TransitFeed; originId: string; destinationId: string;
}) {
  const bounds = useMemo(() => {
    if (!feed.stops.length) return { west: -1, east: 1, south: -1, north: 1 };
    let west = Infinity;
    let east = -Infinity;
    let south = Infinity;
    let north = -Infinity;
    for (const stop of feed.stops) {
      west = Math.min(west, stop.lon);
      east = Math.max(east, stop.lon);
      south = Math.min(south, stop.lat);
      north = Math.max(north, stop.lat);
    }
    return { west, east, south, north };
  }, [feed]);
  const project = (lon: number, lat: number) => ({
    x: 34 + ((lon - bounds.west) / Math.max(0.0001, bounds.east - bounds.west)) * 832,
    y: 306 - ((lat - bounds.south) / Math.max(0.0001, bounds.north - bounds.south)) * 270,
  });
  const routeById = useMemo(() => new Map(feed.routes.map((route) => [route.id, route])), [feed]);
  const stopById = useMemo(() => new Map(feed.stops.map((stop) => [stop.id, stop])), [feed]);
  const stops = useMemo(() => feed.stops.length > 900
    ? feed.stops.filter((_, index) => index % Math.ceil(feed.stops.length / 900) === 0)
    : feed.stops, [feed]);
  const shapes = useMemo(() => feed.shapes.length > 220
    ? feed.shapes.filter((_, index) => index % Math.ceil(feed.shapes.length / 220) === 0)
    : feed.shapes, [feed]);
  const origin = stopById.get(originId);
  const destination = stopById.get(destinationId);

  return <div className="transit-map-wrap">
    <svg className="transit-network-map" viewBox="0 0 900 340" role="img" aria-label="Imported GTFS transit route shapes and stop locations">
      <defs>
        <pattern id="transit-map-grid" width="36" height="36" patternUnits="userSpaceOnUse">
          <path d="M36 0H0V36" fill="none" stroke="rgba(32,54,41,.08)" strokeWidth="1" />
        </pattern>
      </defs>
      <rect width="900" height="340" fill="#eef0e6" />
      <rect width="900" height="340" fill="url(#transit-map-grid)" />
      {shapes.map((shape) => {
        const route = routeById.get(shape.routeId);
        const stride = Math.max(1, Math.ceil(shape.points.length / 120));
        const points = shape.points.filter((_, index) => index % stride === 0 || index === shape.points.length - 1)
          .map(([lon, lat]) => {
            const point = project(lon, lat);
            return point.x + ',' + point.y;
          }).join(' ');
        return <polyline key={shape.id} points={points} fill="none" stroke={route?.color ?? '#78947b'}
          strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" strokeOpacity=".68" />;
      })}
      {stops.map((stop) => {
        const point = project(stop.lon, stop.lat);
        const selected = stop.id === originId || stop.id === destinationId;
        return <circle key={stop.id} cx={point.x} cy={point.y} r={selected ? 5.5 : 1.9}
          fill={stop.id === originId ? '#16866c' : stop.id === destinationId ? '#c16f4a' : '#304b38'}
          stroke={selected ? '#fffdf7' : 'none'} strokeWidth="2" opacity={selected ? 1 : .52} />;
      })}
      {origin && <text x={project(origin.lon, origin.lat).x + 10} y={project(origin.lon, origin.lat).y - 9}
        fill="#146b58" fontSize="10" fontWeight="700">ORIGIN</text>}
      {destination && <text x={project(destination.lon, destination.lat).x + 10} y={project(destination.lon, destination.lat).y - 9}
        fill="#a65b3d" fontSize="10" fontWeight="700">DESTINATION</text>}
      {!feed.shapes.length && <text x="450" y="170" textAnchor="middle" fill="#68786a" fontSize="13">
        This feed has no shapes.txt geometry — stop locations are shown only.
      </text>}
    </svg>
    <div className="transit-map-legend"><span><i className="transit-legend-route" /> ROUTE SHAPES</span><span><i className="transit-legend-stop" /> GTFS STOP / PLATFORM</span><span><i className="transit-legend-origin" /> SELECTED ENDPOINTS</span></div>
  </div>;
}

function JourneyResult({ journey, feed, exportReport }: {
  journey: TransitJourney; feed: TransitFeed; exportReport: () => void;
}) {
  const routeById = new Map(feed.routes.map((route) => [route.id, route]));
  return <section className="transit-journey-result" aria-live="polite">
    <div className="transit-result-head">
      <div><span className="transit-overline">EARLIEST SCHEDULED ARRIVAL</span><strong>{Math.floor(journey.totalMinutes)}<small> MIN</small></strong></div>
      <div className="transit-result-arrival"><small>ARRIVAL</small><b>{formatGtfsClock(journey.arrival)}</b></div>
      <button className="transit-export-button" onClick={exportReport}><ArrowDownToLine size={14} /> EXPORT</button>
    </div>
    <div className="transit-result-meta">
      <span><Clock3 size={13} /> {journey.initialWaitMinutes.toFixed(0)} min initial wait</span>
      <span><Route size={13} /> {journey.transfers} {journey.transfers === 1 ? 'transfer' : 'transfers'}</span>
      <span><CalendarDays size={13} /> Service day {journey.serviceDate}</span>
      <span><TrainFront size={13} /> {journey.transferBufferMinutes} min transfer buffer</span>
    </div>
    <div className="transit-itinerary">
      {journey.legs.map((leg, index) => {
        const route = routeById.get(leg.routeId);
        return <article className="transit-leg" key={leg.tripId + '-' + index}>
          <div className="transit-leg-marker"><span style={{ background: route?.color ?? '#78947b' }}>{index + 1}</span>{index < journey.legs.length - 1 && <i />}</div>
          <div className="transit-leg-main">
            <div className="transit-leg-top"><b>{leg.routeLabel}</b><small>{describeTransitRouteType(leg.routeType)}</small><strong>{formatGtfsClock(leg.departure)} → {formatGtfsClock(leg.arrival)}</strong></div>
            <div className="transit-leg-stops"><span><b>{leg.fromStopName}</b><small>BOARD</small></span><span><b>{leg.toStopName}</b><small>ALIGHT · {leg.stopCount} {leg.stopCount === 1 ? 'segment' : 'segments'}</small></span></div>
          </div>
        </article>;
      })}
    </div>
    <p className="transit-result-note">{journey.realtimeApplied ? 'Realtime trip-delay updates were applied to matching trip identifiers at query time. ' : 'This itinerary uses the static schedule baseline. '}Vehicle positions and alerts are retrieved separately and do not alter route choice. Times are interpreted in the agency service-day clock; values after midnight may be shown as +1d.</p>
  </section>;
}

export function TransitResearchLab({ dataset, feed, onFeedChange }: Props) {
  const [busy, setBusy] = useState(false);
  const [realtime, setRealtime] = useState<TransitRealtimeSnapshot | null>(null);
  const [realtimeStatus, setRealtimeStatus] = useState<'idle' | 'loading' | 'live' | 'stale' | 'not-configured' | 'unavailable'>('idle');
  const [realtimeMessage, setRealtimeMessage] = useState('');
  const [searching, setSearching] = useState(false);
  const [error, setError] = useState('');
  const [journeyError, setJourneyError] = useState('');
  const [journey, setJourney] = useState<TransitJourney | null>(null);
  const [sourceUrl, setSourceUrl] = useState('');
  const [licence, setLicence] = useState('');
  const [originId, setOriginId] = useState('');
  const [destinationId, setDestinationId] = useState('');
  const [serviceDate, setServiceDate] = useState(localDateValue);
  const [departureTime, setDepartureTime] = useState('08:30');
  const [transferBuffer, setTransferBuffer] = useState(3);
  const workerRef = useRef<Worker | null>(null);
  const workerFeedIdentityRef = useRef('');

  const feedIdentity = (value: TransitFeed) => value.metadata.sha256 + '|' + value.metadata.fileName + '|' + value.metadata.importedAt;

  useEffect(() => {
    if (!feed) { setRealtime(null); setRealtimeStatus('idle'); setRealtimeMessage('Import a static feed to pair it with realtime trip updates.'); return; }
    let stopped = false;
    let timer: number | undefined;
    const refresh = async () => {
      if (!stopped) setRealtimeStatus((current) => current === 'live' ? 'live' : 'loading');
      try {
        const response = await fetch('/api/transit/realtime', { headers: { Accept: 'application/json' } });
        const body = await response.json() as TransitRealtimeSnapshot & { error?: string; warnings?: string[] };
        if (stopped) return;
        if (response.status === 503) {
          setRealtime(null); setRealtimeStatus('not-configured');
          setRealtimeMessage(body.error ?? 'No realtime provider has been configured for this deployment.');
        } else if (!response.ok) {
          setRealtime(null); setRealtimeStatus('unavailable');
          setRealtimeMessage(body.error ?? 'Realtime provider request failed.');
        } else {
          setRealtime(body);
          const ageMs = body.headerTimestamp ? Date.now() - body.headerTimestamp * 1000 : 0;
          const stale = !body.headerTimestamp || ageMs > 120_000;
          setRealtimeStatus(stale ? 'stale' : 'live');
          setRealtimeMessage((body.tripUpdates?.length ?? 0) + ' trip updates · ' +
            (body.vehiclePositions?.length ?? 0) + ' vehicle positions · ' +
            (body.alerts?.length ?? 0) + ' service alerts' +
            (body.warnings?.length ? ' · ' + body.warnings.join(' ') : ''));
        }
      } catch (cause) {
        if (stopped) return;
        setRealtimeStatus('unavailable');
        setRealtimeMessage(cause instanceof Error ? cause.message : 'Realtime feed could not be reached.');
      } finally {
        if (!stopped) timer = window.setTimeout(refresh, 30_000);
      }
    };
    void refresh();
    return () => { stopped = true; if (timer !== undefined) window.clearTimeout(timer); };
  }, [feed?.metadata.sha256, feed?.metadata.fileName]);

  const bindWorker = (worker: Worker) => {
    workerRef.current = worker;
    worker.onmessage = (event: MessageEvent<WorkerReply>) => {
      if (event.data.type === 'parsed') {
        workerFeedIdentityRef.current = feedIdentity(event.data.feed);
        onFeedChange(event.data.feed);
        setBusy(false);
        return;
      }
      if (event.data.type === 'hydrated') return;
      if (event.data.type === 'journey') {
        setJourney(event.data.journey);
        setJourneyError(event.data.journey ? '' : 'No scheduled itinerary was found for this service date and departure time.');
        setSearching(false);
        return;
      }
      if (event.data.type === 'error') {
        if (event.data.operation === 'parse') {
          setError(event.data.message);
          setBusy(false);
        } else {
          setJourneyError(event.data.message);
          setSearching(false);
        }
      }
    };
    worker.onerror = () => {
      setError('The GTFS worker stopped unexpectedly. Try a smaller or standards-compliant archive.');
      setBusy(false);
      setSearching(false);
      worker.terminate();
      workerRef.current = null;
      workerFeedIdentityRef.current = '';
    };
  };

  useEffect(() => () => {
    workerRef.current?.terminate();
    workerRef.current = null;
    workerFeedIdentityRef.current = '';
  }, []);

  useEffect(() => {
    if (!feed) {
      workerFeedIdentityRef.current = '';
      return;
    }
    const identity = feedIdentity(feed);
    if (workerRef.current && workerFeedIdentityRef.current === identity) return;
    workerRef.current?.terminate();
    const worker = new Worker(new URL('../workers/gtfs.worker.ts', import.meta.url), { type: 'module' });
    bindWorker(worker);
    workerFeedIdentityRef.current = identity;
    worker.postMessage({ type: 'hydrate-feed', feed });
  }, [feed]);

  useEffect(() => {
    if (!feed) return;
    const centre = dataset?.center;
    let first = feed.stops[0];
    let second = feed.stops.find((stop) => stop.id !== first?.id);
    if (centre) {
      let firstDistance = Infinity;
      let secondDistance = Infinity;
      const longitudeScale = Math.cos(centre.lat * Math.PI / 180);
      for (const stop of feed.stops) {
        const distance = (stop.lat - centre.lat) ** 2 +
          ((stop.lon - centre.lon) * longitudeScale) ** 2;
        if (distance < firstDistance) {
          second = first;
          secondDistance = firstDistance;
          first = stop;
          firstDistance = distance;
        } else if (stop.id !== first?.id && distance < secondDistance) {
          second = stop;
          secondDistance = distance;
        }
      }
    }
    setOriginId(first?.id ?? '');
    setDestinationId(second?.id ?? '');
    setJourney(null);
    setJourneyError('');
  }, [feed, dataset?.center?.lat, dataset?.center?.lon]);

  const realtimeActive = realtimeStatus === 'live' ? realtime : null;
  const selectedOriginStop = feed?.stops.find((stop) => stop.id === originId) ?? null;
  const selectedDestinationStop = feed?.stops.find((stop) => stop.id === destinationId) ?? null;
  const originWalkingAccess = useMemo(() => selectedOriginStop ? estimateTransitStopWalkingAccess(dataset, selectedOriginStop) : null, [dataset, selectedOriginStop]);
  const destinationWalkingAccess = useMemo(() => selectedDestinationStop ? estimateTransitStopWalkingAccess(dataset, selectedDestinationStop) : null, [dataset, selectedDestinationStop]);

  const routeTypeCounts = useMemo(() => {
    const counts = new Map<number, number>();
    for (const route of feed?.routes ?? []) counts.set(route.type, (counts.get(route.type) ?? 0) + 1);
    return [...counts.entries()].sort((a, b) => a[0] - b[0]);
  }, [feed]);

  const stopsInStudyArea = useMemo(() => {
    if (!feed || !dataset) return null;
    const { west, east, north, south } = dataset.bounds;
    let count = 0;
    for (const stop of feed.stops) {
      if (stop.lon >= west && stop.lon <= east && stop.lat >= south && stop.lat <= north) count += 1;
    }
    return count;
  }, [feed, dataset]);

  const importFeed = async (file: File) => {
    if (!file.name.toLowerCase().endsWith('.zip')) {
      setError('Choose a GTFS Schedule ZIP archive. Extracted folders are not accepted by this importer.');
      return;
    }
    if (file.size > 80 * 1024 * 1024) {
      setError('The compressed archive exceeds the 80 MB import limit.');
      return;
    }
    if (sourceUrl.trim()) {
      try {
        const parsed = new URL(sourceUrl);
        if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') throw new Error('Unsupported protocol');
      } catch {
        setError('Enter a valid public source URL, or leave the field blank.');
        return;
      }
    }
    setError('');
    setJourneyError('');
    setJourney(null);
    setBusy(true);
    onFeedChange(null);
    workerRef.current?.terminate();
    workerFeedIdentityRef.current = '';
    const worker = new Worker(new URL('../workers/gtfs.worker.ts', import.meta.url), { type: 'module' });
    bindWorker(worker);
    try {
      const buffer = await file.arrayBuffer();
      worker.postMessage({
        type: 'parse-gtfs',
        buffer,
        metadata: {
          fileName: file.name,
          sourceUrl: sourceUrl.trim(),
          licence: licence.trim(),
          importedAt: new Date().toISOString(),
        },
      }, [buffer]);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'The selected file could not be read.');
      setBusy(false);
      worker.terminate();
      workerRef.current = null;
      workerFeedIdentityRef.current = '';
    }
  };

  const searchJourney = () => {
    if (!feed || !workerRef.current || searching) return;
    setJourney(null);
    setJourneyError('');
    setSearching(true);
    workerRef.current.postMessage({
      type: 'find-journey',
      originStopId: originId,
      destinationStopId: destinationId,
      serviceDate,
      departureTime,
      transferBufferMinutes: transferBuffer,
      realtime: realtimeActive,
    });
  };

  const exportReport = () => {
    if (!feed || !journey) return;
    downloadJson('nexus-transit-itinerary-' + slugify(feed.metadata.fileName) + '.json', {
      product: 'NEXUS / TRANSIT RESEARCH',
      schemaVersion: 1,
      exportedAt: new Date().toISOString(),
      source: feed.metadata,
      feedCounts: feed.counts,
      query: { serviceDate, departureTime, transferBufferMinutes: transferBuffer, originStopId: originId, destinationStopId: destinationId },
      journey,
      feedWarnings: feed.warnings,
      realtimeSnapshot: realtimeActive,
      walkingAccess: { origin: originWalkingAccess, destination: destinationWalkingAccess },
      method: 'Earliest-arrival Connection Scan Algorithm with supported frequency expansion and stop/route/trip transfer constraints. GTFS-Realtime trip delay overlays are applied when fresh and trip identifiers match. OSM proximity provides straight-line stop-to-pedestrian-network connectors, not complete station pathways or door-to-door routing.',
    });
  };

  const replaceFeed = () => {
    workerRef.current?.terminate();
    workerRef.current = null;
    workerFeedIdentityRef.current = '';
    onFeedChange(null);
    setJourney(null);
    setError('');
    setJourneyError('');
  };

  return <section className="transit-lab panel" aria-labelledby="transit-lab-title">
    <div className="transit-lab-heading">
      <div>
        <span className="transit-lab-kicker">NEXUS / SCHEDULED MOBILITY / 07</span>
        <h2 id="transit-lab-title">Transit, on its <em>own terms.</em></h2>
        <p>Import an agency-published GTFS Schedule feed and interrogate actual stop sequences, service calendars and scheduled departures. Timetables are evaluated separately from the OSM street graph.</p>
      </div>
      <div className="transit-lab-stamp"><TrainFront size={18} /><span>GTFS<br />SCHEDULE</span></div>
    </div>

    <div className={'transit-realtime-panel ' + realtimeStatus}>
      <div><b>02 / GTFS-Realtime operations</b><small>TRIP UPDATES · VEHICLE POSITIONS · SERVICE ALERTS · 30 S POLL</small></div>
      <strong>{realtimeStatus === 'live' ? 'LIVE' : realtimeStatus === 'stale' ? 'STALE' : realtimeStatus === 'not-configured' ? 'NOT CONFIGURED' : realtimeStatus === 'loading' ? 'CONNECTING' : realtimeStatus === 'unavailable' ? 'UNAVAILABLE' : 'WAITING'}</strong>
      <span>{realtimeMessage}</span>
    </div>

    <div className="transit-import-panel">
      <div className="transit-import-top">
        <span className="transit-import-icon"><FileArchive size={18} /></span>
        <div><b>01 / Schedule feed ingestion</b><small>GTFS STATIC · ZIP ARCHIVE · SHA-256 FINGERPRINT</small></div>
        {feed && <span className="transit-import-status"><CheckCircle2 size={14} /> VALIDATED</span>}
      </div>
      <div className="transit-import-fields">
        <label>PUBLIC SOURCE URL <input value={sourceUrl} onChange={(event) => setSourceUrl(event.target.value)} placeholder="https://agency.gov/gtfs.zip" spellCheck={false} /></label>
        <label>LICENCE / TERMS <input value={licence} onChange={(event) => setLicence(event.target.value)} placeholder="e.g. Open Government Licence" /></label>
        <label className="transit-upload-control"><Upload size={15} /> {busy ? 'Reading archive…' : 'Choose GTFS ZIP'}<input type="file" accept=".zip,application/zip" disabled={busy} onChange={(event) => {
          const file = event.currentTarget.files?.[0];
          if (file) void importFeed(file);
          event.currentTarget.value = '';
        }} /></label>
        {feed && <button className="transit-replace-button" onClick={replaceFeed}>Replace feed</button>}
      </div>
      {busy && <div className="transit-processing" role="status"><span /><b>Validating schedule tables in a background worker…</b><small>ZIP integrity · table structure · stop/trip references · monotonic times</small></div>}
      {error && <p className="transit-error" role="alert"><AlertTriangle size={14} /> {error}</p>}
      <p className="transit-import-footnote">Accepts standard GTFS Schedule ZIP files. The archive is processed locally in your browser; only recognised text tables are retained. 80 MB compressed / 120 MB expanded limits apply. No feed is uploaded to a NEXUS server.</p>
    </div>

    {feed && <>
      <div className="transit-feed-overview">
        <div className="transit-feed-title"><div><span className="transit-overline">02 / IMPORTED DATASET</span><h3>{feed.metadata.agencyNames.join(' · ') || feed.metadata.fileName}</h3><p>{feed.metadata.fileName} · imported {new Date(feed.metadata.importedAt).toLocaleString()}</p></div>
          <div className="transit-fingerprint"><small>SHA-256</small><code>{feed.metadata.sha256 === 'unavailable' ? 'UNAVAILABLE' : feed.metadata.sha256.slice(0, 16) + '…'}</code></div>
        </div>
        <div className="transit-stat-grid">
          <div><strong>{feed.counts.stops.toLocaleString()}</strong><span>STOPS / PLATFORMS</span></div>
          <div><strong>{feed.counts.routes.toLocaleString()}</strong><span>ROUTES</span></div>
          <div><strong>{feed.counts.trips.toLocaleString()}</strong><span>TRIPS IN FEED</span></div>
          <div><strong>{feed.counts.connections.toLocaleString()}</strong><span>SCHEDULED CONNECTIONS</span></div>
        </div>
        <div className="transit-type-breakdown">{routeTypeCounts.map(([type, count]) => <span key={type}><i />{describeTransitRouteType(type)} <b>{count}</b></span>)}</div>
        <div className="transit-meta-strip">
          <span><Database size={13} /> {feed.metadata.agencyTimezones.join(', ') || 'Timezone not supplied'}</span>
          <span><MapPinned size={13} /> {stopsInStudyArea === null ? 'Load an OSM study area for geographic coverage comparison' : stopsInStudyArea.toLocaleString() + ' stops inside the loaded OSM bounding box'}</span>
          <span><Route size={13} /> {feed.counts.shapeLines.toLocaleString()} route shapes</span>
        </div>
        <TransitNetworkPreview feed={feed} originId={originId} destinationId={destinationId} />
      </div>

      <div className="transit-planner-panel">
        <div className="transit-planner-title"><span className="transit-overline">03 / SCHEDULE QUERY</span><b>Find a departure.</b><small>Earliest arrival · fixed service date · feed-local service-day clock</small></div>
        <div className="transit-query-grid">
          <TransitStopPicker label="FROM STOP" stops={feed.stops} value={originId} onChange={setOriginId} />
          <TransitStopPicker label="TO STOP" stops={feed.stops} value={destinationId} onChange={setDestinationId} />
          <label>SERVICE DATE <input type="date" value={serviceDate} onChange={(event) => setServiceDate(event.target.value)} /></label>
          <label>DEPART NO EARLIER THAN <input value={departureTime} onChange={(event) => setDepartureTime(event.target.value)} placeholder="08:30" /></label>
          <label>TRANSFER BUFFER <select value={transferBuffer} onChange={(event) => setTransferBuffer(Number(event.target.value))}>
            <option value={0}>0 minutes</option><option value={2}>2 minutes</option><option value={3}>3 minutes</option><option value={5}>5 minutes</option><option value={8}>8 minutes</option><option value={10}>10 minutes</option>
          </select></label>
          <button className="transit-search-button" onClick={searchJourney} disabled={searching || !originId || !destinationId || originId === destinationId}>
            {searching ? <><Activity size={15} className="transit-spin" /> Scanning timetable…</> : <><Route size={15} /> Find scheduled journey</>}
          </button>
        </div>
        <p className="transit-clock-note">GTFS allows service times beyond 24:00. Enter 25:15 for 1:15 AM on the following civil day. The service date remains the day on which that service began.</p>
        {journeyError && <p className="transit-error" role="alert"><AlertTriangle size={14} /> {journeyError}</p>}
        {journey && <>
          <JourneyResult journey={journey} feed={feed} exportReport={exportReport} />
          <div className="transit-walking-connectors">
            <b>OSM pedestrian-network station connectors</b>
            <span>Origin / {selectedOriginStop?.name}: {originWalkingAccess?.snapDistanceMeters === null || !originWalkingAccess ? '—' : originWalkingAccess.snapDistanceMeters.toFixed(0) + ' m'} · {originWalkingAccess?.status ?? 'unavailable'}</span>
            <span>Destination / {selectedDestinationStop?.name}: {destinationWalkingAccess?.snapDistanceMeters === null || !destinationWalkingAccess ? '—' : destinationWalkingAccess.snapDistanceMeters.toFixed(0) + ' m'} · {destinationWalkingAccess?.status ?? 'unavailable'}</span>
            <small>These are straight-line snaps from GTFS stop coordinates to the nearest node incident to an OSM pedestrian edge. They are proximity diagnostics, not verified station entrances, platform pathways or full walking access/egress routes.</small>
          </div>
        </>}
      </div>

      {feed.warnings.length > 0 && <details className="transit-warnings">
        <summary><AlertTriangle size={14} /> Import limitations & validation notes <b>{feed.warnings.length}</b></summary>
        <ul>{feed.warnings.map((warning) => <li key={warning}>{warning}</li>)}</ul>
      </details>}
      <div className="transit-method-note"><b>MODEL CONTRACT</b><span>GTFS Schedule remains the static service baseline. Fresh matching GTFS-Realtime trip updates adjust the searched connections; vehicle positions and alerts are retrieved separately and do not alter path choice. exact_times=0 frequency services are represented at deterministic headway boundaries and must be interpreted as estimates. Transfer types 0–3 are applied; in-seat types 4–5 remain unsupported. OSM stop connectors are straight-line proximity snaps, not full first/last-mile walking routes. No fares or station pathway/elevator graph is modelled.</span></div>
    </>}
  </section>;
}
