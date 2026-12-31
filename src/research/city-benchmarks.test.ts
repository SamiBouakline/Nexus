import { describe, expect, it } from 'vitest';
import { compareCityBenchmarks, parseCityBenchmarkCsv, runCityBenchmark } from './city-benchmarks';

const input = {
  city: 'Toronto', mode: 'walk',
  source: { name: 'Independent travel-time survey', url: 'https://data.example/survey', licence: 'Open data', asOfDate: '2026-08-01' },
  modelVersion: '2.0.0', datasetVersion: 'osm-snapshot-2026-08',
  baseSeed: 42,
  observations: [
    { id: 'a', predictedMinutes: 10, observedMinutes: 12 },
    { id: 'b', predictedMinutes: 18, observedMinutes: 15 },
    { id: 'c', predictedMinutes: 20, observedMinutes: 20 },
    { id: 'd', predictedMinutes: 30, observedMinutes: 25 },
  ],
};

describe('repeatable city benchmark suite', () => {
  it('computes standard error metrics and stable bootstrap intervals', () => {
    const a = runCityBenchmark(input, '2026-12-31T12:00:00.000Z');
    const b = runCityBenchmark(input, '2026-12-31T12:00:00.000Z');
    expect(a.metrics.meanAbsoluteError).toBe(2.5);
    expect(a.metrics.meanBias).toBe(1.5);
    expect(a.metrics.rootMeanSquaredError).toBeCloseTo(Math.sqrt(9.5), 4);
    expect(a.inputFingerprint).toBe(b.inputFingerprint);
    expect(a.metrics.maeConfidenceInterval95).toEqual(b.metrics.maeConfidenceInterval95);
  });

  it('groups multi-city CSV records and compares repeated runs by city and mode', () => {
    const csv = [
      'city,observation_id,mode,predicted_minutes,observed_minutes,source_name,source_url,licence,as_of_date,model_version,dataset_version',
      'Toronto,1,walk,10,12,Survey,https://data.example/s,Open,2026-08-01,2.0.0,osm-a',
      'Toronto,2,walk,18,15,Survey,https://data.example/s,Open,2026-08-01,2.0.0,osm-a',
      'Montreal,1,drive,22,20,Survey,https://data.example/s,Open,2026-08-01,2.0.0,osm-a',
      'Montreal,2,drive,24,20,Survey,https://data.example/s,Open,2026-08-01,2.0.0,osm-a',
    ].join('\n');
    const a = parseCityBenchmarkCsv(csv);
    const b = parseCityBenchmarkCsv(csv.replace(',10,12,', ',12,12,'));
    expect(a.map((item) => item.city)).toEqual(['Montreal', 'Toronto']);
    expect(compareCityBenchmarks(a, b)).toHaveLength(2);
    expect(() => runCityBenchmark({ ...input, observations: [{ id: 'only', predictedMinutes: 2, observedMinutes: 3 }] })).toThrow(/between 2 and 100,000/i);
  });

  it('rejects repeated IDs and invalid source metadata', () => {
    expect(() => runCityBenchmark({ ...input, observations: [input.observations[0], input.observations[0]] })).toThrow(/unique IDs/i);
    expect(() => runCityBenchmark({ ...input, source: { ...input.source, url: 'javascript:alert(1)' } })).toThrow(/valid HTTP or HTTPS/i);
  });
});
