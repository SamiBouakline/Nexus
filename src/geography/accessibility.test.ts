import { describe, expect, it } from 'vitest';
import { analyzeAccessibility, classifyServiceFeature } from './accessibility';
import type { GeoDataset, GeoFeature } from './openstreetmap';

const feature = (kind: GeoFeature['kind'], tags: Record<string, string>): GeoFeature => ({
  id: 'fixture/service',
  kind,
  name: 'Fixture',
  tags,
  coordinates: [[-79, 43]],
});

describe('service classification', () => {
  it('recognizes healthcare, education, grocery, transit and park tags', () => {
    expect(classifyServiceFeature(feature('amenity', { healthcare: 'clinic' }))).toBe('healthcare');
    expect(classifyServiceFeature(feature('amenity', { amenity: 'school' }))).toBe('education');
    expect(classifyServiceFeature(feature('amenity', { shop: 'supermarket' }))).toBe('groceries');
    expect(classifyServiceFeature(feature('amenity', { public_transport: 'platform' }))).toBe('transit');
    expect(classifyServiceFeature(feature('green', { leisure: 'park' }))).toBe('parks');
  });

  it('does not treat generic grass or forest land-use as a mapped public park', () => {
    expect(classifyServiceFeature(feature('green', { landuse: 'grass' }))).toBeNull();
    expect(classifyServiceFeature(feature('green', { landuse: 'forest' }))).toBeNull();
  });

  it('separates community facilities from healthcare and recognizes specialist OSM service tags', () => {
    expect(classifyServiceFeature(feature('amenity', { amenity: 'social_facility' }))).toBe('community');
    expect(classifyServiceFeature(feature('amenity', { amenity: 'social_facility', social_facility: 'nursing_home' }))).toBe('healthcare');
    expect(classifyServiceFeature(feature('amenity', { shop: 'butcher' }))).toBe('groceries');
    expect(classifyServiceFeature(feature('amenity', { railway: 'platform' }))).toBe('transit');
  });
});

describe('network accessibility analysis', () => {
  const dataset: GeoDataset = {
    place: 'Fixture district',
    loadedAt: '2026-12-27T00:00:00.000Z',
    bounds: { west: -79.0012, south: 42.9993, east: -78.9978, north: 43.0007 },
    center: { lat: 43, lon: -79 },
    nodes: [
      { id: 'a', lat: 43, lon: -79.001 },
      { id: 'b', lat: 43, lon: -79.000 },
      { id: 'c', lat: 43, lon: -78.999 },
    ],
    edges: [
      { from: 'a', to: 'b', distanceM: 81, highway: 'residential', walkable: true, walkReverse: true },
      { from: 'b', to: 'a', distanceM: 81, highway: 'residential', walkable: true, walkReverse: true },
      { from: 'b', to: 'c', distanceM: 81, highway: 'footway', walkable: true, walkReverse: true },
      { from: 'c', to: 'b', distanceM: 81, highway: 'footway', walkable: true, walkReverse: true },
    ],
    features: [
      { id: 'node/1', kind: 'amenity', name: 'Market', tags: { shop: 'supermarket' }, coordinates: [[-79.001, 43]] },
    ],
    stats: { roads: 2, buildings: 0, greenSpaces: 0, amenities: 1, networkNodes: 3, networkEdges: 4 },
  };

  it('measures grid-cell access over the street graph and leaves absent categories undefined', () => {
    const result = analyzeAccessibility(dataset, { sampleSpacingM: 75, maxSnapDistanceM: 120 });

    expect(result.schemaVersion).toBe('nexus-accessibility/1.0');
    expect(result.summaries.groceries.facilityCount).toBe(1);
    expect(result.summaries.groceries.networkMatchedFacilities).toBe(1);
    expect(result.summaries.groceries.coverageWithin10MinPct).not.toBeNull();
    expect(result.summaries.healthcare.facilityCount).toBe(0);
    expect(result.summaries.healthcare.coverageWithin10MinPct).toBeNull();
    expect(result.samples.length).toBeGreaterThan(0);
    expect(result.samples.every((sample) => sample.distancesM.groceries === null || sample.distancesM.groceries >= 0)).toBe(true);
    expect(result.summaries.groceries.coverageWithin5MinPct!).toBeLessThanOrEqual(result.summaries.groceries.coverageWithin10MinPct!);
    expect(result.summaries.groceries.coverageWithin10MinPct!).toBeLessThanOrEqual(result.summaries.groceries.coverageWithin15MinPct!);
    expect(result.datasetImportedAt).toBe(dataset.loadedAt);
    expect(result.attribution).toContain('OpenStreetMap');
    expect(result.networkMethod).toContain('Dijkstra');
  });

  it('excludes mapped facilities marked private from public-access counts', () => {
    const privateDataset = {
      ...dataset,
      features: [{ id: 'node/2', kind: 'amenity' as const, name: 'Private market', tags: { shop: 'supermarket', access: 'private' }, coordinates: [[-79.001, 43] as [number, number]] }],
    };
    const result = analyzeAccessibility(privateDataset, { sampleSpacingM: 75, maxSnapDistanceM: 120 });
    expect(result.summaries.groceries.facilityCount).toBe(0);
    expect(result.summaries.groceries.coverageWithin10MinPct).toBeNull();
  });
});
