import { describe, expect, it } from 'vitest';
import type { GeoDataset } from './openstreetmap';
import type { TransitFeed } from './gtfs';
import { connectMapEndpointsToTransit } from './transit-access';

function fixture() {
  const dataset = {
    place: 'Walking graph fixture',
    loadedAt: '2026-12-29T00:00:00.000Z',
    source: 'OpenStreetMap fixture',
    bounds: { west: -79.381, south: 43.649, east: -79.377, north: 43.651 },
    center: { lat: 43.65, lon: -79.379 },
    features: [],
    nodes: [
      { id: 'n0', lat: 43.65, lon: -79.38 },
      { id: 'n1', lat: 43.65, lon: -79.379 },
      { id: 'n2', lat: 43.65, lon: -79.3785 },
      { id: 'n3', lat: 43.65, lon: -79.378 },
      { id: 'n4', lat: 43.65, lon: -79.377 },
    ],
    edges: [
      { from: 'n0', to: 'n1', distanceM: 81, highway: 'footway', walkable: true, walkReverse: true },
      { from: 'n1', to: 'n0', distanceM: 81, highway: 'footway', walkable: true, walkReverse: true },
      { from: 'n1', to: 'n2', distanceM: 40, highway: 'footway', walkable: true, walkReverse: true },
      { from: 'n2', to: 'n1', distanceM: 40, highway: 'footway', walkable: true, walkReverse: true },
      { from: 'n2', to: 'n3', distanceM: 40, highway: 'footway', walkable: true, walkReverse: true },
      { from: 'n3', to: 'n2', distanceM: 40, highway: 'footway', walkable: true, walkReverse: true },
      { from: 'n3', to: 'n4', distanceM: 81, highway: 'footway', walkable: true, walkReverse: true },
      { from: 'n4', to: 'n3', distanceM: 81, highway: 'footway', walkable: true, walkReverse: true },
    ],
    stats: { roads: 1, buildings: 0, greenSpaces: 0, amenities: 0, networkNodes: 5, networkEdges: 8 },
  } as unknown as GeoDataset;
  const feed = {
    metadata: {
      fileName: 'fixture.zip', sourceUrl: '', licence: '', importedAt: '2026-12-29T00:00:00.000Z',
      sha256: 'fixture', agencyNames: [], agencyTimezones: [],
    },
    stops: [
      { id: 'S1', name: 'West Platform', lat: 43.65, lon: -79.379 },
      { id: 'S2', name: 'East Platform', lat: 43.65, lon: -79.378 },
    ],
    routes: [], connections: [], shapes: [], calendars: [], exceptions: [],
    transferRules: [], transferRulesPresent: false, frequenciesPresent: false,
    counts: { agencies: 0, stops: 2, routes: 0, trips: 0, connections: 0, shapeLines: 0, skippedFrequencyTrips: 0, invalidStopTimeRows: 0 },
    warnings: [],
  } as unknown as TransitFeed;
  return { dataset, feed };
}

describe('OSM pedestrian first / last-mile transit access', () => {
  it('connects selected OSM endpoints to the best reachable GTFS stops', () => {
    const { dataset, feed } = fixture();
    const result = connectMapEndpointsToTransit(dataset, feed, 'n0', 'n4');
    expect(result.originStopId).toBe('S1');
    expect(result.destinationStopId).toBe('S2');
    expect(result.originWalkMeters).toBeGreaterThan(0);
    expect(result.destinationWalkMeters).toBeGreaterThan(0);
    expect(result.originWalkMinutes).toBeGreaterThan(0);
    expect(result.method).toBe('osm-directed-walking-network');
  });

  it('rejects endpoints outside the bounded local walk-catchment search', () => {
    const { dataset, feed } = fixture();
    expect(() => connectMapEndpointsToTransit(dataset, feed, 'missing', 'n4')).toThrow(/endpoints on the active OSM walking network/i);
  });

  it('rejects a walking speed outside the supported analysis interval', () => {
    const { dataset, feed } = fixture();
    expect(() => connectMapEndpointsToTransit(dataset, feed, 'n0', 'n4', 20)).toThrow(/walking speed/i);
  });
});
