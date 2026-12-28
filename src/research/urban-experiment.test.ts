import { describe, expect, it } from 'vitest';
import type { GeoDataset } from '../geography/openstreetmap';
import { runUrbanNetworkExperiment } from './urban-experiment';

const dataset: GeoDataset = {
  place: 'Research test district',
  loadedAt: '2026-12-28T00:00:00.000Z',
  source: 'test fixture',
  bounds: { west: -79.002, south: 42.999, east: -78.998, north: 43.002 },
  center: { lat: 43.0005, lon: -79 },
  nodes: [
    { id: 'a', lat: 43, lon: -79.001 },
    { id: 'b', lat: 43.001, lon: -79.001 },
    { id: 'c', lat: 43.001, lon: -78.999 },
    { id: 'd', lat: 43, lon: -78.999 },
  ],
  edges: [
    { from: 'a', to: 'b', distanceM: 110, highway: 'residential' },
    { from: 'b', to: 'a', distanceM: 110, highway: 'residential' },
    { from: 'b', to: 'c', distanceM: 165, highway: 'residential' },
    { from: 'c', to: 'b', distanceM: 165, highway: 'residential' },
    { from: 'c', to: 'd', distanceM: 110, highway: 'residential' },
    { from: 'd', to: 'c', distanceM: 110, highway: 'residential' },
    { from: 'd', to: 'a', distanceM: 165, highway: 'residential' },
    { from: 'a', to: 'd', distanceM: 165, highway: 'residential' },
  ],
  features: [
    { id: 'building-a', kind: 'building', name: '', tags: { building: 'apartments' }, coordinates: [[-79.001, 43]] },
    { id: 'building-b', kind: 'building', name: '', tags: { building: 'yes' }, coordinates: [[-79.001, 43.001]] },
    { id: 'building-c', kind: 'building', name: '', tags: { building: 'house' }, coordinates: [[-78.999, 43.001]] },
    { id: 'market-a', kind: 'amenity', name: 'Market', tags: { shop: 'supermarket' }, coordinates: [[-79.001, 43]] },
    { id: 'clinic-a', kind: 'amenity', name: 'Clinic', tags: { amenity: 'clinic' }, coordinates: [[-79.0009, 43.0001]] },
    { id: 'school-a', kind: 'amenity', name: 'School', tags: { amenity: 'school' }, coordinates: [[-78.999, 43.001]] },
  ],
  stats: { roads: 4, buildings: 3, greenSpaces: 0, amenities: 3, networkNodes: 4, networkEdges: 8 },
};

describe('network experiment demand sampling and reproducibility', () => {
  it('records the built-form proxy inputs and creates deterministic report values', () => {
    const options = { replicates: 4, agentsPerReplicate: 8, baseSeed: 123456, demandSamplingModel: 'built-form-proxy' as const };
    const first = runUrbanNetworkExperiment(dataset, options);
    const second = runUrbanNetworkExperiment(dataset, options);
    expect(first.settings.demandSamplingModel).toBe('built-form-proxy');
    expect(first.settings.demandFeaturesUsed).toBe(6);
    expect(first.dataset.fingerprint).toBe(second.dataset.fingerprint);
    expect(first.scenarios.map((scenario) => scenario.replicateMetrics)).toEqual(
      second.scenarios.map((scenario) => scenario.replicateMetrics),
    );
    expect(first.scenarios[0].metrics.meanTravelTimeMin.confidenceInterval95).not.toBeNull();
    expect(first.scenarios[0].metrics.meanTravelTimeMin.sampleCount).toBe(4);
  });

  it('retains uniform sampling as a reproducible comparison baseline', () => {
    const report = runUrbanNetworkExperiment(dataset, {
      replicates: 4,
      agentsPerReplicate: 8,
      baseSeed: 123456,
      demandSamplingModel: 'uniform',
    });
    expect(report.settings.demandSamplingModel).toBe('uniform');
    expect(report.methodology[0]).toMatch(/sampled uniformly/);
  });

  it('falls back to uniform sampling when no buildings or amenities are available', () => {
    const noFeatureDataset = { ...dataset, features: [] };
    const report = runUrbanNetworkExperiment(noFeatureDataset, {
      replicates: 4,
      agentsPerReplicate: 8,
      baseSeed: 123456,
      demandSamplingModel: 'built-form-proxy',
    });
    expect(report.settings.demandSamplingModel).toBe('uniform');
    expect(report.settings.demandFeaturesUsed).toBe(0);
    expect(report.methodology[0]).toMatch(/uniform fallback/);
  });
});
