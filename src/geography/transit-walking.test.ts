import { describe, expect, it } from 'vitest';
import { estimateTransitStopWalkingAccess } from './transit-walking';
import type { GeoDataset } from './openstreetmap';
import type { TransitStop } from './gtfs';

const stop: TransitStop = { id: 'station-1', name: 'Central', lat: 43.65, lon: -79.38 };
const dataset: GeoDataset = {
  place: 'Test city', loadedAt: '2026-12-31T12:00:00Z',
  bounds: { west: -79.4, south: 43.6, east: -79.3, north: 43.7 },
  center: { lat: 43.65, lon: -79.35 },
  features: [], nodes: [
    { id: 'n1', lat: 43.6501, lon: -79.3801 },
    { id: 'n2', lat: 43.651, lon: -79.381 },
  ],
  edges: [{ from: 'n1', to: 'n2', distanceM: 130, highway: 'footway', walkable: true, walkReverse: true }],
  stats: { roads: 1, buildings: 0, greenSpaces: 0, amenities: 0, networkNodes: 2, networkEdges: 1 },
};

describe('OSM transit stop walking access', () => {
  it('snaps a GTFS stop to the nearest pedestrian edge node', () => {
    const result = estimateTransitStopWalkingAccess(dataset, stop);
    expect(result.status).toBe('connected');
    expect(result.nodeId).toBe('n1');
    expect(result.snapDistanceMeters).toBeLessThan(20);
  });

  it('does not treat a motor-only graph as pedestrian access', () => {
    const roadOnly = { ...dataset, edges: [{ from: 'n1', to: 'n2', distanceM: 130, highway: 'motorway', walkable: false }] };
    expect(estimateTransitStopWalkingAccess(roadOnly, stop).status).toBe('no-pedestrian-network');
  });

  it('reports a stop beyond the configured snap distance as unconnected', () => {
    const farStop = { ...stop, lat: 43.67, lon: -79.36 };
    expect(estimateTransitStopWalkingAccess(dataset, farStop, 50).status).toBe('outside-snap-limit');
  });
});
