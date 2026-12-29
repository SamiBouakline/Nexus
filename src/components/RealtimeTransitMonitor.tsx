import { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Radio, RefreshCw } from 'lucide-react';
import type { TransitFeed } from '../geography/gtfs';
import './research-data.css';

interface Props { feed: TransitFeed | null; }
interface RealtimePayload {
  configured?: boolean;
  retrievedAt?: string;
  headerTimestamp?: number | null;
  entityCount?: number;
  matchedTripUpdates?: Array<{ tripId: string; routeId: string; delaySeconds: number | null; stopUpdates: number; relationship: string }>;
  vehiclePositions?: Array<{ tripId: string; routeId: string; vehicleId: string; latitude: number; longitude: number; currentStopId?: string; timestamp?: number }>;
  alerts?: Array<{ header: string; description: string; effect: string }>;
  error?: string;
  warning?: string;
}

export function RealtimeTransitMonitor({ feed }: Props) {
  const [payload, setPayload] = useState<RealtimePayload | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    if (!feed) return;
    setBusy(true); setError('');
    try {
      const response = await fetch('/api/transit/realtime', { headers: { Accept: 'application/json' }, cache: 'no-store' });
      const result = await response.json() as RealtimePayload;
      if (!response.ok) throw new Error(result.error || 'Live transit feed is unavailable.');
      setPayload(result);
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not retrieve the realtime feed.'); }
    finally { setBusy(false); }
  }, [feed]);

  useEffect(() => {
    setPayload(null); setError('');
    if (!feed) return;
    void refresh();
    const timer = window.setInterval(() => void refresh(), 30_000);
    return () => window.clearInterval(timer);
  }, [feed?.metadata.sha256, refresh]);

  const ageSeconds = useMemo(() => payload?.headerTimestamp
    ? Math.max(0, Math.floor(Date.now() / 1000 - payload.headerTimestamp)) : null, [payload]);
  const matchedUpdates = payload?.matchedTripUpdates ?? [];
  const staticTripIds = useMemo(() => new Set(feed?.connections.flatMap((c) => [c.tripId, c.sourceTripId ?? c.tripId]) ?? []), [feed]);
  const matched = matchedUpdates.filter((item) => staticTripIds.has(item.tripId));

  return <section className="research-data-panel realtime-transit-panel">
    <div className="research-data-heading">
      <span className="research-data-icon"><Radio size={17} /></span>
      <div><span>LIVE MOBILITY / 04</span><h3>GTFS-Realtime operations feed</h3><p>Trip updates, vehicle positions and service alerts, matched against the imported schedule.</p></div>
      <button className="research-data-action" disabled={!feed || busy} onClick={() => void refresh()}><RefreshCw size={13} className={busy ? 'research-spin' : ''} /> {busy ? 'POLLING' : 'REFRESH'}</button>
    </div>
    {!feed ? <p className="research-data-empty">Import a static GTFS Schedule feed first. GTFS-Realtime entities are resolved against a compatible static schedule and are not a standalone route timetable.</p> : <>
      {error && <p className="research-data-error" role="alert">{error}</p>}
      {payload && <>
        <div className="research-data-facts">
          <span><b>FEED ENTITIES</b> {payload.entityCount ?? '—'}</span>
          <span><b>MATCHED TRIPS</b> {matched.length.toLocaleString()}</span>
          <span><b>VEHICLES</b> {payload.vehiclePositions?.length ?? 0}</span>
          <span><b>ALERTS</b> {payload.alerts?.length ?? 0}</span>
          <span><b>HEADER AGE</b> {ageSeconds === null ? 'UNKNOWN' : ageSeconds + ' s'}</span>
        </div>
        {payload.warning && <p className="research-data-caveat">{payload.warning}</p>}
        {ageSeconds !== null && ageSeconds > 90 && <p className="research-data-error"><AlertTriangle size={13} /> Feed timestamp is older than the 90-second best-practice target for trip updates / vehicle positions.</p>}
        <div className="research-data-realtime-list">
          {matched.slice(0, 12).map((item) => <div key={item.tripId}><span><b>{item.routeId || 'Route unavailable'}</b><small>Trip {item.tripId}</small></span><strong className={item.delaySeconds !== null && item.delaySeconds > 0 ? 'is-delayed' : ''}>{item.delaySeconds === null ? item.relationship : (item.delaySeconds > 0 ? '+' : '') + Math.round(item.delaySeconds / 60) + ' min'}</strong></div>)}
          {matched.length === 0 && <p>No realtime trip updates matched the imported static GTFS trip IDs in this snapshot.</p>}
        </div>
        {(payload.alerts ?? []).slice(0, 5).map((alert, i) => <div className="research-data-alert" key={i}><AlertTriangle size={14} /><span><b>{alert.header || 'Service alert'}</b><small>{alert.description}</small></span></div>)}
        <p className="research-data-caveat">This module reports live operational entities; it does not yet rewrite the static Connection Scan route graph with delay propagation, cancellations, added trips or detour geometry. Matched trip updates are a subset of the realtime payload, not proof that unmatched trips are on time.</p>
        <p className="research-data-provenance">LAST RECEIVED {payload.retrievedAt ? new Date(payload.retrievedAt).toLocaleString() : 'UNKNOWN'} · AUTO-POLL 30 SECONDS · SOURCE PROTOBUF</p>
      </>}
    </>}
  </section>;
}
