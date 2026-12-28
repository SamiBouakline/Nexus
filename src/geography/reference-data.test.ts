import { describe, expect, it } from 'vitest';
import { parseReferenceGeoJson } from './reference-data';
import { compareFacilityInventory } from './validation';
import type { GeoDataset } from './openstreetmap';

const sampleDataset: GeoDataset = {
  place: 'Test district',
  loadedAt: '2026-12-28T00:00:00.000Z',
  bounds: { west: -79.002, south: 42.999, east: -78.998, north: 43.001 },
  center: { lat: 43, lon: -79 },
  features: [
    { id: 'osm-grocery-a', kind: 'amenity', name: 'Market A', tags: { shop: 'supermarket' }, coordinates: [[-79.0001, 43]] },
    { id: 'osm-grocery-b', kind: 'amenity', name: 'Market B', tags: { shop: 'supermarket' }, coordinates: [[-78.9993, 43]] },
  ],
  nodes: [],
  edges: [],
  stats: { roads: 0, buildings: 0, greenSpaces: 0, amenities: 2, networkNodes: 0, networkEdges: 0 },
};

describe('native geographic reference ingestion', () => {
  it('parses Point and MultiPoint features with source category attributes', () => {
    const result = parseReferenceGeoJson({
      type: 'FeatureCollection',
      features: [
        { type: 'Feature', id: 'A', properties: { name: 'Central Park', TYPE: 'Park' }, geometry: { type: 'Point', coordinates: [-79, 43] } },
        { type: 'Feature', id: 'B', properties: { name: 'Community asset', TYPE: 'Community Centre' }, geometry: { type: 'MultiPoint', coordinates: [[-79.01, 43.01], [-79.02, 43.02]] } },
      ],
    });
    expect(result.records).toHaveLength(3);
    expect(result.records[0].category).toBe('parks');
    expect(result.records[1].category).toBe('community');
    expect(result.geometryCounts.points).toBe(1);
    expect(result.geometryCounts.multipoints).toBe(1);
  });

  it('retains polygon rings for geometry-aware validation and supports MultiPolygon', () => {
    const result = parseReferenceGeoJson({
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature', id: 'park-1', properties: { name: 'Boundary Park', category: 'parks' },
          geometry: { type: 'Polygon', coordinates: [[[-79.001, 42.9995], [-78.999, 42.9995], [-78.999, 43.0005], [-79.001, 43.0005], [-79.001, 42.9995]]] },
        },
        {
          type: 'Feature', id: 'park-2', properties: { name: 'Multi Park', category: 'parks' },
          geometry: { type: 'MultiPolygon', coordinates: [[[[ -79.001, 42.9995], [-79, 42.9995], [-79, 43], [-79.001, 42.9995]]]] },
        },
      ],
    });
    expect(result.records).toHaveLength(2);
    expect(result.records[0].polygons?.[0][0]).toHaveLength(5);
    expect(result.records[1].polygons).toHaveLength(1);
    expect(result.geometryCounts.polygons).toBe(1);
    expect(result.geometryCounts.multipolygons).toBe(1);
  });

  it('rejects declared non-WGS84 CRS and invalid coordinate ranges', () => {
    expect(() => parseReferenceGeoJson({
      type: 'FeatureCollection',
      crs: { properties: { name: 'EPSG:3857' } },
      features: [],
    })).toThrow(/WGS84/);
    expect(() => parseReferenceGeoJson({
      type: 'FeatureCollection',
      features: [{ type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: [500000, 4800000] } }],
    })).toThrow(/EPSG:4326/);
  });

  it('uses polygon containment when comparing OSM points to a park boundary', () => {
    const references = parseReferenceGeoJson({
      type: 'FeatureCollection',
      features: [{
        type: 'Feature', id: 'reference-park', properties: { name: 'Municipal Park', category: 'parks' },
        geometry: { type: 'Polygon', coordinates: [[[-79.001, 42.9995], [-78.999, 42.9995], [-78.999, 43.0005], [-79.001, 43.0005], [-79.001, 42.9995]]] },
      }],
    }).records;
    const parkDataset: GeoDataset = {
      ...sampleDataset,
      features: [{
        id: 'osm-park', kind: 'green', name: 'Mapped park', tags: { leisure: 'park' },
        coordinates: [[-79.0001, 43], [-79.0002, 43], [-79.0002, 43.0001], [-79.0001, 43],],
      }],
      stats: { ...sampleDataset.stats, amenities: 0, greenSpaces: 1 },
    };
    const result = compareFacilityInventory(parkDataset, references, 100);
    expect(result.matched).toBe(1);
    expect(result.matches[0].distanceM).toBe(0);
  });

  it('maximizes one-to-one matches when the nearest-first greedy choice would strand a reference', () => {
    const references = [
      { id: 'flexible-reference', name: 'Flexible', category: 'groceries' as const, lat: 43, lon: -79.0000 },
      { id: 'constrained-reference', name: 'Constrained', category: 'groceries' as const, lat: 43, lon: -79.0008 },
    ];
    const result = compareFacilityInventory(sampleDataset, references, 100);
    expect(result.matched).toBe(2);
    expect(result.matches).toHaveLength(2);
    expect(new Set(result.matches.map((match) => match.osmId)).size).toBe(2);
  });
});
