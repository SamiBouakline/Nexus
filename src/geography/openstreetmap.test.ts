import { describe, expect, it } from 'vitest';
import { normalizeOverpass, representativePoint, shortestStreetRoute } from './openstreetmap';
import type { GeoDataset } from './openstreetmap';

const bounds = { west: -79.002, south: 43.000, east: -78.998, north: 43.004 };

describe('OSM geometry representative points', () => {
  it('uses a closed polygon centroid rather than its first vertex', () => {
    const point = representativePoint({
      coordinates: [
        [-79.001, 43.000],
        [-79.000, 43.000],
        [-79.000, 43.001],
        [-79.001, 43.001],
        [-79.001, 43.000],
      ],
    });
    expect(point?.lon).toBeCloseTo(-79.0005, 7);
    expect(point?.lat).toBeCloseTo(43.0005, 7);
  });

  it('uses the point itself for node features and a vertex mean for open line geometry', () => {
    expect(representativePoint({ coordinates: [[-79, 43]] })).toEqual({ lon: -79, lat: 43 });
    const linePoint = representativePoint({ coordinates: [[-79, 43], [-78.999, 43.002]] });
    expect(linePoint?.lon).toBeCloseTo(-78.9995, 7);
    expect(linePoint?.lat).toBeCloseTo(43.001, 7);
  });
});

describe('OpenStreetMap normalization and pedestrian routing', () => {
  it('imports healthcare, retail and public transport features represented as nodes or ways', () => {
    const dataset = normalizeOverpass('Test district', { lat: 43.002, lon: -79 }, bounds, {
      elements: [
        {
          type: 'way', id: 10, tags: { highway: 'residential', foot: 'no' },
          geometry: [{ lat: 43.001, lon: -79.001 }, { lat: 43.001, lon: -79.000 }],
        },
        {
          type: 'way', id: 11, tags: { shop: 'supermarket' },
          geometry: [{ lat: 43.002, lon: -79.001 }, { lat: 43.002, lon: -79.000 }, { lat: 43.0022, lon: -79.0005 }],
        },
        { type: 'node', id: 12, lat: 43.001, lon: -79.000, tags: { healthcare: 'clinic' } },
        { type: 'node', id: 13, lat: 43.0015, lon: -79.0005, tags: { public_transport: 'platform' } },
      ],
    });

    expect(dataset.features.filter((feature) => feature.kind === 'amenity')).toHaveLength(3);
    expect(dataset.features.find((feature) => feature.id === 'way/11')?.kind).toBe('amenity');
    expect(dataset.edges.length).toBeGreaterThan(0);
    expect(dataset.edges.every((edge) => edge.walkable === false)).toBe(true);
  });

  it('imports office and craft services and preserves the Overpass provider', () => {
    const dataset = normalizeOverpass('Test district', { lat: 43.002, lon: -79 }, bounds, {
      elements: [
        { type: 'node', id: 20, lat: 43.001, lon: -79.001, tags: { office: 'lawyer' } },
        { type: 'way', id: 21, tags: { craft: 'carpenter' }, geometry: [{ lat: 43.002, lon: -79.001 }, { lat: 43.002, lon: -79.000 }] },
      ],
    }, 'overpass.test');
    expect(dataset.source).toBe('overpass.test');
    expect(dataset.features.filter(feature => feature.kind === 'amenity')).toHaveLength(2);
    expect(dataset.features.map(feature => feature.tags.office ?? feature.tags.craft)).toEqual(['lawyer', 'carpenter']);
  });

  it('allows walking in both directions on a one-way vehicle edge when pedestrian access permits it', () => {
    const dataset: GeoDataset = {
      place: 'Test district',
      loadedAt: '2026-12-27T00:00:00.000Z',
      bounds,
      center: { lat: 43.002, lon: -79 },
      features: [],
      nodes: [
        { id: 'a', lat: 43.002, lon: -79.001 },
        { id: 'b', lat: 43.002, lon: -79.000 },
      ],
      edges: [{ from: 'a', to: 'b', distanceM: 81, highway: 'residential', walkable: true, walkReverse: true }],
      stats: { roads: 1, buildings: 0, greenSpaces: 0, amenities: 0, networkNodes: 2, networkEdges: 1 },
    };

    expect(shortestStreetRoute(dataset, 'b', 'a', 'drive')).toEqual([]);
    expect(shortestStreetRoute(dataset, 'b', 'a', 'walk')).toEqual(['b', 'a']);
  });

  it('does not route pedestrians over links explicitly tagged as inaccessible', () => {
    const dataset: GeoDataset = {
      place: 'Test district',
      loadedAt: '2026-12-27T00:00:00.000Z',
      bounds,
      center: { lat: 43.002, lon: -79 },
      features: [],
      nodes: [
        { id: 'a', lat: 43.002, lon: -79.001 },
        { id: 'b', lat: 43.002, lon: -79.000 },
      ],
      edges: [{ from: 'a', to: 'b', distanceM: 81, highway: 'residential', walkable: false, walkReverse: true }],
      stats: { roads: 1, buildings: 0, greenSpaces: 0, amenities: 0, networkNodes: 2, networkEdges: 1 },
    };

    expect(shortestStreetRoute(dataset, 'a', 'b', 'walk')).toEqual([]);
  });
});
