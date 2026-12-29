import GtfsRealtimeBindings from 'gtfs-realtime-bindings';

export const config = { maxDuration: 15 };

type EnvLike = typeof globalThis & { process?: { env?: Record<string, string | undefined> } };
const env = (globalThis as EnvLike).process?.env ?? {};

function json(body: unknown, status = 200, cache = 'private, no-store') {
  return new Response(JSON.stringify(body), {
    status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': cache, 'X-Content-Type-Options': 'nosniff' },
  });
}

function translatedText(value: unknown): string {
  if (!value || typeof value !== 'object') return '';
  const translations = (value as { translation?: Array<{ text?: string }> }).translation ?? [];
  return translations.find((item) => typeof item.text === 'string' && item.text.trim())?.text?.trim() ?? '';
}

export async function GET(request: Request): Promise<Response> {
  if (request.method !== 'GET') return json({ error: 'Use GET for the GTFS-Realtime feed.' }, 405);
  const configuredUrl = env.NEXUS_GTFS_RT_FEED_URL?.trim();
  if (!configuredUrl) {
    return json({ configured: false, error: 'GTFS-Realtime is not configured on this deployment. Set NEXUS_GTFS_RT_FEED_URL in the server environment; never place an agency token in browser code.' }, 503);
  }

  let url: URL;
  try { url = new URL(configuredUrl); }
  catch { return json({ error: 'NEXUS_GTFS_RT_FEED_URL is not a valid URL.' }, 500); }
  if (url.protocol !== 'https:') return json({ error: 'GTFS-Realtime upstream URLs must use HTTPS.' }, 500);

  try {
    const headers = new Headers({ Accept: 'application/x-protobuf, application/octet-stream' });
    const apiKey = env.NEXUS_GTFS_RT_API_KEY?.trim();
    if (apiKey) headers.set(env.NEXUS_GTFS_RT_AUTH_HEADER?.trim() || 'x-api-key', apiKey);
    const response = await fetch(url, { headers, signal: AbortSignal.timeout(10_000), cache: 'no-store' });
    if (!response.ok) return json({ error: 'GTFS-Realtime provider returned HTTP ' + response.status + '.' }, 502);
    const buffer = await response.arrayBuffer();
    if (buffer.byteLength === 0 || buffer.byteLength > 25 * 1024 * 1024) return json({ error: 'GTFS-Realtime response is empty or exceeds the 25 MB safety limit.' }, 413);
    const message = GtfsRealtimeBindings.transit_realtime.FeedMessage.decode(new Uint8Array(buffer));
    const headerTimestamp = message.header?.timestamp ? Number(message.header.timestamp) : null;
    const entities = message.entity ?? [];

    const matchedTripUpdates = entities.flatMap((entity) => {
      const update = entity.tripUpdate;
      const tripId = update?.trip?.tripId ?? '';
      if (!tripId) return [];
      const delays = (update?.stopTimeUpdate ?? []).flatMap((item) => [
        item.departure?.delay, item.arrival?.delay,
      ]).filter((value): value is number => value !== null && value !== undefined);
      const meanDelay = delays.length ? delays.reduce((sum, value) => sum + value, 0) / delays.length : null;
      return [{
        tripId,
        routeId: update?.trip?.routeId ?? '',
        delaySeconds: meanDelay,
        stopUpdates: update?.stopTimeUpdate?.length ?? 0,
        relationship: String(update?.trip?.scheduleRelationship ?? 'SCHEDULED'),
      }];
    });

    const vehiclePositions = entities.flatMap((entity) => {
      const vehicle = entity.vehicle;
      const position = vehicle?.position;
      if (!position || typeof position.latitude !== 'number' || typeof position.longitude !== 'number') return [];
      if (Math.abs(position.latitude) > 90 || Math.abs(position.longitude) > 180) return [];
      return [{
        tripId: vehicle?.trip?.tripId ?? '',
        routeId: vehicle?.trip?.routeId ?? '',
        vehicleId: vehicle?.vehicle?.id ?? entity.id,
        latitude: position.latitude,
        longitude: position.longitude,
        ...(vehicle?.stopId ? { currentStopId: vehicle.stopId } : {}),
        ...(vehicle?.timestamp ? { timestamp: Number(vehicle.timestamp) } : {}),
      }];
    });

    const alerts = entities.flatMap((entity) => {
      const alert = entity.alert;
      if (!alert) return [];
      return [{
        header: translatedText(alert.headerText),
        description: translatedText(alert.descriptionText),
        effect: String(alert.effect ?? 'UNKNOWN'),
      }];
    });

    return json({
      configured: true,
      retrievedAt: new Date().toISOString(),
      headerTimestamp,
      entityCount: entities.length,
      matchedTripUpdates,
      vehiclePositions,
      alerts,
      warning: message.header?.incrementality === 1
        ? 'The source reports differential incrementality; this endpoint currently treats each response as a full snapshot. Confirm producer semantics before relying on incremental deletions.'
        : '',
      source: 'GTFS-Realtime protobuf feed',
    }, 200, 'private, no-store');
  } catch (cause) {
    return json({ error: cause instanceof Error ? 'Could not decode GTFS-Realtime response: ' + cause.message : 'Could not decode GTFS-Realtime response.' }, 502);
  }
}
