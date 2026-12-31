import { describe, expect, it } from 'vitest';
import { compareExperimentSnapshots, createResearchProvenance } from './provenance';

describe('research provenance', () => {
  it('creates a stable manifest hash for identical ordered and unordered settings', async () => {
    const base = {
      modelName: 'NEXUS walking accessibility',
      modelVersion: '2.0.0',
      datasetFingerprint: 'osm-fnv1a-abc123',
      baseSeed: 7,
      settings: { threshold: 15, speed: 4.5 },
      sources: [{ name: 'OpenStreetMap', url: 'https://www.openstreetmap.org', licence: 'ODbL', retrievedAt: '2026-12-31T12:00:00Z' }],
    };
    const first = await createResearchProvenance(base, '2026-12-31T12:00:00Z');
    const second = await createResearchProvenance({ ...base, settings: { speed: 4.5, threshold: 15 } }, '2026-12-31T12:00:00Z');
    expect(first.manifestSha256).toBe(second.manifestSha256);
  });

  it('compares overlapping metrics and preserves zero-baseline percentage as null', () => {
    const result = compareExperimentSnapshots(
      { id: 'a', label: 'Baseline', modelVersion: '1', datasetFingerprint: 'x', metrics: { time: 10, zero: 0 } },
      { id: 'b', label: 'Policy', modelVersion: '2', datasetFingerprint: 'x', metrics: { time: 8, zero: 2, extra: 3 } },
    );
    expect(result).toEqual([
      { metric: 'time', baseline: 10, comparison: 8, absoluteDelta: -2, percentDelta: -20 },
      { metric: 'zero', baseline: 0, comparison: 2, absoluteDelta: 2, percentDelta: null },
    ]);
  });
});
