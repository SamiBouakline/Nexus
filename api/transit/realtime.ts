import GtfsRealtimeBindings from 'gtfs-realtime-bindings';

export const config = { maxDuration: 20 };

const env = (globalThis as typeof globalThis & {
  process?: { env?: Record<string, string | undefined> };
}).process?.env ?? {};
const MAX_FEED_BYTES = 5 * 1024 * 1024;

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}

function numeric(value: unknown): number | undefined {
  if (value === undefined || value === null) return undefined;
  const candidate = value && typeof value === 'object' && 'toNumber' in value
    ? Number((value as { toNumber: () => number }).toNumber())
    : Number(value);
  return Number.isFinite(candidate) ? candidate : undefined;
}

function translated(value: any): string {
  return (value?.translation ?? [])
    .map((item: any) => typeof item?.text === 'string' ? item.text : '')
    .filter(Boolean)
    .join(' / ');
}

async function loadFeed(urlValue: string | undefined, kind: 'trip' | 'vehicle' | 'alert') {
  if (!urlValue?.trim()) return null;
  let url: URL;
  try {
    url = new URL(urlValue);
    if (url.protocol !== 'https:') throw new Error('GTFS-Realtime endpoints must use HTTPS.');
  } catch (error) {
    throw new Error(kind + ' feed URL is invalid: ' + (error instanceof Error ? error.message : 'invalid URL'));
  }

  const headers: Record<string, string> = { Accept: 'application/x-protobuf, application/octet-stream' };
  const key = env.GTFS_RT_API_KEY;
  const header = env.GTFS_RT_API_KEY_HEADER?.trim() || 'x-api-key';
  if (key) headers[header] = key;

  const response = await fetch(url, { headers, signal: AbortSignal.timeout(8_000), redirect: 'error' });
  if (!response.ok) throw new Error(kind + ' feed returned HTTP ' + response.status + '.');
  const declaredSize = Number(response.headers.get('content-length') ?? 0);
  if (declaredSize > MAX_FEED_BYTES) throw new Error(kind + ' feed exceeds the 5 MB safety limit.');
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes.byteLength > MAX_FEED_BYTES) throw new Error(kind + ' feed exceeds the 5 MB safety limit.');
  const decoded: any = GtfsRealtimeBindings.transit_realtime.FeedMessage.decode(bytes);
  return { decoded, fetchedAt: new Date().toISOString() };
}

export async function GET(request: Request): Promise<Response> {
  if (request.method !== 'GET') return json({ error: 'Use GET to read realtime transit updates.' }, 405);
  const configured = [
    env.GTFS_RT_TRIP_UPDATES_URL,
    env.GTFS_RT_VEHICLE_POSITIONS_URL,
    env.GTFS_RT_ALERTS_URL,
  ].some((value) => Boolean(value?.trim()));
  if (!configured) return json({
    error: 'GTFS-Realtime is not configured for this deployment.',
    requiredEnvironment: ['GTFS_RT_TRIP_UPDATES_URL', 'GTFS_RT_VEHICLE_POSITIONS_URL', 'GTFS_RT_ALERTS_URL'],
  }, 503);

  const warnings: string[] = [];
  const settled = await Promise.all([
    loadFeed(env.GTFS_RT_TRIP_UPDATES_URL, 'trip'),
    loadFeed(env.GTFS_RT_VEHICLE_POSITIONS_URL, 'vehicle'),
    loadFeed(env.GTFS_RT_ALERTS_URL, 'alert'),
  ].map(async (promise) => {
    try { return await promise; }
    catch (error) {
      warnings.push(error instanceof Error ? error.message : 'A realtime feed could not be loaded.');
      return null;
    }
  }));

  const [tripFeed, vehicleFeed, alertFeed] = settled;
  if (!tripFeed && !vehicleFeed && !alertFeed) return json({ error: 'No configured GTFS-Realtime feed could be loaded.', warnings }, 502);

  const tripUpdates = (tripFeed?.decoded.entity ?? []).flatMap((entity: any) => {
    const update = entity.tripUpdate;
    const tripId = update?.trip?.tripId;
    if (!tripId) return [];
    const stopUpdates = (update.stopTimeUpdate ?? []).flatMap((stop: any) => {
      if (!stop.stopId) return [];
      return [{
        stopId: String(stop.stopId),
        ...(numeric(stop.arrival?.delay) !== undefined ? { arrivalDelaySeconds: numeric(stop.arrival.delay) } : {}),
        ...(numeric(stop.departure?.delay) !== undefined ? { departureDelaySeconds: numeric(stop.departure.delay) } : {}),
        ...(numeric(stop.arrival?.time) !== undefined ? { arrivalTime: numeric(stop.arrival.time) } : {}),
        ...(numeric(stop.departure?.time) !== undefined ? { departureTime: numeric(stop.departure.time) } : {}),
      }];
    });
    return [{
      tripId: String(tripId),
      ...(numeric(update.delay) !== undefined ? { delaySeconds: numeric(update.delay) } : {}),
      cancelled: update.trip?.scheduleRelationship === 3,
      stopUpdates,
    }];
  });

  const vehiclePositions = (vehicleFeed?.decoded.entity ?? []).flatMap((entity: any) => {
    const vehicle = entity.vehicle;
    const latitude = numeric(vehicle?.position?.latitude);
    const longitude = numeric(vehicle?.position?.longitude);
    if (latitude === undefined || longitude === undefined || Math.abs(latitude) > 90 || Math.abs(longitude) > 180) return [];
    return [{
      vehicleId: String(vehicle.vehicle?.id ?? entity.id ?? 'unknown'),
      ...(vehicle.trip?.tripId ? { tripId: String(vehicle.trip.tripId) } : {}),
      ...(vehicle.trip?.routeId ? { routeId: String(vehicle.trip.routeId) } : {}),
      latitude,
      longitude,
      ...(numeric(vehicle.timestamp) !== undefined ? { updatedAt: numeric(vehicle.timestamp) } : {}),
    }];
  });

  const alerts = (alertFeed?.decoded.entity ?? []).flatMap((entity: any) => {
    const alert = entity.alert;
    if (!alert) return [];
    const informed = alert.informedEntity ?? [];
    return [{
      id: String(entity.id ?? 'alert-' + alertsLength(alertFeed?.decoded.entity ?? [], entity)),
      header: translated(alert.headerText),
      description: translated(alert.descriptionText),
      ...(numeric(alert.cause) !== undefined ? { cause: numeric(alert.cause) } : {}),
      ...(numeric(alert.effect) !== undefined ? { effect: numeric(alert.effect) } : {}),
      activePeriods: (alert.activePeriod ?? []).map((period: any) => ({
        ...(numeric(period.start) !== undefined ? { start: numeric(period.start) } : {}),
        ...(numeric(period.end) !== undefined ? { end: numeric(period.end) } : {}),
      })),
      routeIds: [...new Set(informed.map((item: any) => item.routeId).filter(Boolean))],
      stopIds: [...new Set(informed.map((item: any) => item.stopId).filter(Boolean))],
    }];
  });

  const headerTimestamp = numeric(tripFeed?.decoded.header?.timestamp ?? vehicleFeed?.decoded.header?.timestamp ?? alertFeed?.decoded.header?.timestamp);
  return json({
    fetchedAt: new Date().toISOString(),
    ...(headerTimestamp !== undefined ? { headerTimestamp } : {}),
    tripUpdates,
    vehiclePositions,
    alerts,
    warnings,
    feedPresence: { tripUpdates: Boolean(tripFeed), vehiclePositions: Boolean(vehicleFeed), alerts: Boolean(alertFeed) },
  });
}

function alertsLength(entities: any[], current: any): number {
  return entities.indexOf(current) + 1;
}
