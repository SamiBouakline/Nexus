import type { TransitConnection } from './gtfs';

export interface TransitRealtimeStopUpdate {
  stopId: string;
  arrivalDelaySeconds?: number;
  departureDelaySeconds?: number;
  arrivalTime?: number;
  departureTime?: number;
}

export interface TransitRealtimeTripUpdate {
  tripId: string;
  delaySeconds?: number;
  cancelled: boolean;
  stopUpdates: TransitRealtimeStopUpdate[];
}

export interface TransitRealtimeVehicle {
  vehicleId: string;
  tripId?: string;
  routeId?: string;
  latitude: number;
  longitude: number;
  updatedAt?: number;
}

export interface TransitRealtimeAlert {
  id: string;
  header: string;
  description: string;
  cause?: number;
  effect?: number;
  activePeriods: Array<{ start?: number; end?: number }>;
  routeIds: string[];
  stopIds: string[];
}

export interface TransitRealtimeSnapshot {
  fetchedAt: string;
  headerTimestamp?: number;
  tripUpdates: TransitRealtimeTripUpdate[];
  vehiclePositions: TransitRealtimeVehicle[];
  alerts: TransitRealtimeAlert[];
  warnings: string[];
}

/** Applies GTFS-Realtime trip/stop delays without mutating the imported static feed. */
export function applyRealtimeToConnections(
  connections: TransitConnection[],
  snapshot: TransitRealtimeSnapshot,
): TransitConnection[] {
  const updates = new Map(snapshot.tripUpdates.map((update) => [update.tripId, update]));
  const result: TransitConnection[] = [];
  for (const connection of connections) {
    const sourceTripId = connection.sourceTripId ?? connection.tripId;
    const update = updates.get(sourceTripId);
    if (!update) {
      result.push(connection);
      continue;
    }
    if (update.cancelled) continue;
    const from = update.stopUpdates.find((item) => item.stopId === connection.fromStopId);
    const to = update.stopUpdates.find((item) => item.stopId === connection.toStopId);
    const departureDelay = from?.departureDelaySeconds ?? update.delaySeconds ?? 0;
    const arrivalDelay = to?.arrivalDelaySeconds ?? update.delaySeconds ?? departureDelay;
    const departure = connection.departure + clampDelay(departureDelay);
    const arrival = Math.max(departure, connection.arrival + clampDelay(arrivalDelay));
    result.push({ ...connection, departure, arrival });
  }
  return result;
}

function clampDelay(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(-3_600, Math.min(14_400, Math.trunc(value)));
}
