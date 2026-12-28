import { describe, expect, it } from 'vitest';
import { normalizeOverpass } from '../src/geography/openstreetmap';
import { runUrbanNetworkExperiment, formatUrbanReportMarkdown, formatUrbanReportCsv } from '../src/research/urban-experiment';

function makeStreetDataset() {
  const center = { lat: 43.651, lon: -79.379 };
  const bounds = { west: -79.381, south: 43.649, east: -79.377, north: 43.653 };
  const line = (lat: number, startLon: number, endLon: number) => [
    { lat, lon: startLon },
    { lat, lon: -79.379 },
    { lat, lon: endLon },
  ];
  const column = (lon: number, startLat: number, endLat: number) => [
    { lat: startLat, lon },
    { lat: 43.651, lon },
    { lat: endLat, lon },
  ];
  return normalizeOverpass('NEXUS test neighbourhood', center, bounds, {
    elements: [
      { type: 'way', id: 1, tags: { highway: 'residential', name: 'North Street' }, geometry: line(43.652, -79.38, -79.378) },
      { type: 'way', id: 2, tags: { highway: 'residential', name: 'Centre Street' }, geometry: line(43.651, -79.38, -79.378) },
      { type: 'way', id: 3, tags: { highway: 'residential', name: 'South Street' }, geometry: line(43.65, -79.38, -79.378) },
      { type: 'way', id: 4, tags: { highway: 'residential', name: 'West Avenue' }, geometry: column(-79.38, 43.65, 43.652) },
      { type: 'way', id: 5, tags: { highway: 'residential', name: 'Middle Avenue' }, geometry: column(-79.379, 43.65, 43.652) },
      { type: 'way', id: 6, tags: { highway: 'residential', name: 'East Avenue' }, geometry: column(-79.378, 43.65, 43.652) },
      { type: 'way', id: 7, tags: { highway: 'footway', name: 'Pedestrian Link' }, geometry: [
        { lat: 43.65, lon: -79.38 }, { lat: 43.651, lon: -79.379 }, { lat: 43.652, lon: -79.378 },
      ] },
    ],
  });
}

describe('NEXUS geographically grounded experiment engine', () => {
  it('uses the imported directed street graph and returns the full research record', () => {
    const dataset = makeStreetDataset();
    const report = runUrbanNetworkExperiment(dataset, { replicates: 4, agentsPerReplicate: 12, baseSeed: 91 });

    expect(report.dataset.place).toBe('NEXUS test neighbourhood');
    expect(report.dataset.counts.networkNodes).toBeGreaterThan(4);
    expect(report.dataset.fingerprint).toMatch(/^fnv1a-[0-9a-f]{8}$/);
    expect(report.scenarios).toHaveLength(5);
    expect(report.counterfactuals).toHaveLength(4);
    expect(report.sensitivity.map((item) => item.id)).toEqual([
      'policy-response', 'congestion-response', 'assumed-car-speed',
    ]);
    expect(report.scenarios.every((item) => item.replicateMetrics.length === 4)).toBe(true);
    expect(report.scenarios.find((item) => item.id === 'integrated')?.zones).toHaveLength(4);
    expect(report.methodology.some((line) => line.includes('directed OSM street edges'))).toBe(true);
  });

  it('is deterministic for a fixed dataset, seed and experiment design', () => {
    const dataset = makeStreetDataset();
    const options = { replicates: 4, agentsPerReplicate: 12, baseSeed: 2026 };
    const first = runUrbanNetworkExperiment(dataset, options);
    const second = runUrbanNetworkExperiment(dataset, options);

    expect(first.dataset.fingerprint).toBe(second.dataset.fingerprint);
    expect(first.scenarios).toEqual(second.scenarios);
    expect(first.counterfactuals).toEqual(second.counterfactuals);
    expect(first.sensitivity).toEqual(second.sensitivity);
  });

  it('compares policies using replicate-paired counterfactual deltas', () => {
    const report = runUrbanNetworkExperiment(makeStreetDataset(), {
      replicates: 4, agentsPerReplicate: 16, baseSeed: 512,
    });
    for (const counterfactual of report.counterfactuals) {
      expect(counterfactual.pairedDeltas.meanTravelTimeMin).toHaveLength(4);
      expect(counterfactual.pairedDeltas.carSharePct).toHaveLength(4);
      expect(counterfactual.deltas.meanTravelTimeMin.mean).toBeCloseTo(
        counterfactual.pairedDeltas.meanTravelTimeMin.reduce((sum, value) => sum + value, 0) / 4,
        2,
      );
    }
  });

  it('exports human-readable and machine-readable research artifacts', () => {
    const report = runUrbanNetworkExperiment(makeStreetDataset(), {
      replicates: 4, agentsPerReplicate: 8, baseSeed: 73,
    });
    const markdown = formatUrbanReportMarkdown(report);
    const csv = formatUrbanReportCsv(report);

    expect(markdown).toContain('Scenario comparison');
    expect(markdown).toContain('Sensitivity analysis');
    expect(markdown).toContain(report.dataset.fingerprint);
    expect(csv).toContain('meanTravelTimeMin_mean');
    expect(csv).toContain('Integrated package');
  });

  it('rejects invalid replicate counts and undersized street graphs', () => {
    const dataset = makeStreetDataset();
    expect(() => runUrbanNetworkExperiment(dataset, {
      replicates: 2, agentsPerReplicate: 12, baseSeed: 7,
    })).toThrow(/Replicates/);

    expect(() => runUrbanNetworkExperiment({ ...dataset, edges: [] }, {
      replicates: 4, agentsPerReplicate: 12, baseSeed: 7,
    })).toThrow(/too small/);
  });
});
