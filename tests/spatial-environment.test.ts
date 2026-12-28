import { describe, expect, it } from 'vitest';
import type { CityState } from '../src/simulation/types';
import { normalizeOverpass } from '../src/geography/openstreetmap';
import { buildSpatialEnvironment } from '../src/geography/spatial-environment';

const baseState = {
  metrics: { carShare: 52 },
  interventions: [],
} as unknown as Pick<CityState, 'interventions' | 'metrics'>;

function makeDataset() {
  return normalizeOverpass(
    'Spatial test district',
    { lat: 43.65, lon: -79.38 },
    { west: -79.384, south: 43.646, east: -79.376, north: 43.654 },
    {
      elements: [
        { type: 'way', id: 1, tags: { highway: 'primary', name: 'Main Road' }, geometry: [
          { lat: 43.65, lon: -79.383 }, { lat: 43.65, lon: -79.379 },
        ] },
        { type: 'way', id: 2, tags: { highway: 'residential', name: 'Park Street' }, geometry: [
          { lat: 43.65, lon: -79.379 }, { lat: 43.65, lon: -79.377 },
        ] },
        { type: 'way', id: 3, tags: { highway: 'residential', name: 'Outer Street' }, geometry: [
          { lat: 43.653, lon: -79.383 }, { lat: 43.653, lon: -79.377 },
        ] },
        { type: 'way', id: 4, tags: { highway: 'footway', name: 'Park Path' }, geometry: [
          { lat: 43.6501, lon: -79.379 }, { lat: 43.6501, lon: -79.378 },
        ] },
        { type: 'way', id: 10, tags: { leisure: 'park', name: 'Central Park' }, geometry: [
          { lat: 43.649, lon: -79.38 }, { lat: 43.651, lon: -79.38 },
          { lat: 43.651, lon: -79.378 }, { lat: 43.649, lon: -79.378 },
        ] },
        { type: 'way', id: 11, tags: { building: 'yes' }, geometry: [
          { lat: 43.649, lon: -79.383 }, { lat: 43.651, lon: -79.383 },
          { lat: 43.651, lon: -79.382 }, { lat: 43.649, lon: -79.382 },
        ] },
        { type: 'node', id: 20, lat: 43.650, lon: -79.3785, tags: { amenity: 'cafe' } },
      ],
    },
  );
}

describe('spatial environmental scenario layers', () => {
  it('returns deterministic, bounded scores for mapped street ways', () => {
    const dataset = makeDataset();
    const first = buildSpatialEnvironment(dataset, baseState);
    const second = buildSpatialEnvironment(dataset, baseState);
    expect(first).toEqual(second);
    expect(first.size).toBe(4);
    for (const reading of first.values()) {
      for (const value of Object.values(reading.baseline)) expect(value).toBeGreaterThanOrEqual(0);
      for (const value of Object.values(reading.baseline)) expect(value).toBeLessThanOrEqual(100);
    }
  });

  it('keeps the baseline fixed and applies different policy effects by street context', () => {
    const dataset = makeDataset();
    const greenPolicy = {
      ...baseState,
      interventions: [{ id: 'green-network', name: 'Green network' }],
    } as unknown as Pick<CityState, 'interventions' | 'metrics'>;
    const baseline = buildSpatialEnvironment(dataset, baseState);
    const scenario = buildSpatialEnvironment(dataset, greenPolicy);
    expect(scenario.get('way/1')?.baseline).toEqual(baseline.get('way/1')?.baseline);
    expect(scenario.get('way/2')?.scenario.canopy).toBeGreaterThan(scenario.get('way/2')?.baseline.canopy ?? 0);
    expect(scenario.get('way/3')?.scenario).toEqual(scenario.get('way/3')?.baseline);
  });

  it('allocates pedestrian and road-pricing effects to different street types', () => {
    const dataset = makeDataset();
    const pedestrianPolicy = {
      ...baseState,
      interventions: [{ id: 'pedestrian-core', name: 'Pedestrian core' }],
    } as unknown as Pick<CityState, 'interventions' | 'metrics'>;
    const pricingPolicy = {
      ...baseState,
      interventions: [{ id: 'congestion-pricing', name: 'Congestion pricing' }],
    } as unknown as Pick<CityState, 'interventions' | 'metrics'>;
    const pedestrian = buildSpatialEnvironment(dataset, pedestrianPolicy);
    const pricing = buildSpatialEnvironment(dataset, pricingPolicy);
    expect(pedestrian.get('way/2')?.scenario.walkability).toBeGreaterThan(pedestrian.get('way/2')?.baseline.walkability ?? 0);
    expect(pricing.get('way/1')?.scenario.air).toBeGreaterThan(pricing.get('way/1')?.baseline.air ?? 0);
    const mainRoadEffect = (pricing.get('way/1')?.scenario.air ?? 0) - (pricing.get('way/1')?.baseline.air ?? 0);
    const localStreetEffect = (pricing.get('way/2')?.scenario.air ?? 0) - (pricing.get('way/2')?.baseline.air ?? 0);
    expect(mainRoadEffect).toBeGreaterThan(localStreetEffect);
  });
});
