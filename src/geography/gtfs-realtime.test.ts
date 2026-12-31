import { describe, expect, it } from 'vitest';
import { applyRealtimeToConnections } from './gtfs-realtime';
import type { TransitConnection } from './gtfs';

const connection: TransitConnection = {
  tripId: 'trip-1', sourceTripId: 'trip-1', serviceId: 'weekday', routeId: 'route-1',
  fromStopId: 'A', toStopId: 'B', departure: 28_800, arrival: 29_400,
  pickupAllowed: true, dropoffAllowed: true,
};

describe('GTFS-Realtime overlays', () => {
  it('applies stop-specific departure and arrival delays without mutating the static baseline', () => {
    const result = applyRealtimeToConnections([connection], {
      fetchedAt: '2026-12-31T12:00:00.000Z',
      tripUpdates: [{
        tripId: 'trip-1', cancelled: false, delaySeconds: 120,
        stopUpdates: [
          { stopId: 'A', departureDelaySeconds: 180 },
          { stopId: 'B', arrivalDelaySeconds: 240 },
        ],
      }],
      vehiclePositions: [], alerts: [], warnings: [],
    });
    expect(result[0].departure).toBe(28_980);
    expect(result[0].arrival).toBe(29_640);
    expect(connection.departure).toBe(28_800);
  });

  it('removes cancelled trips from the active connection stream', () => {
    const result = applyRealtimeToConnections([connection], {
      fetchedAt: '2026-12-31T12:00:00.000Z',
      tripUpdates: [{ tripId: 'trip-1', cancelled: true, stopUpdates: [] }],
      vehiclePositions: [], alerts: [], warnings: [],
    });
    expect(result).toHaveLength(0);
  });

  it('matches frequency instances against their original trips.txt identifier', () => {
    const frequencyConnection = { ...connection, tripId: 'trip-1@frequency-30600-0', sourceTripId: 'trip-1' };
    const result = applyRealtimeToConnections([frequencyConnection], {
      fetchedAt: '2026-12-31T12:00:00.000Z',
      tripUpdates: [{ tripId: 'trip-1', cancelled: false, delaySeconds: 60, stopUpdates: [] }],
      vehiclePositions: [], alerts: [], warnings: [],
    });
    expect(result[0].departure).toBe(28_860);
  });
});
