import { describe, expect, it } from 'vitest';
import { parseEnvironmentalCsv, summarizeEnvironmentalObservations } from './environment-observations';

describe('environmental observation ingestion', () => {
  const header = 'id,variable,value,unit,latitude,longitude,observed_at,source,basis,source_url,licence';
  it('validates and summarizes measured canopy and sensor observations', () => {
    const rows = [
      't1,tree_canopy_percent,42,%,43.65,-79.38,2026-08-01T12:00:00Z,Toronto canopy survey,instrument-observed,https://data.example/tree,Open',
      't2,tree_canopy_percent,58,%,43.66,-79.37,2026-08-01T12:00:00Z,Toronto canopy survey,instrument-observed,https://data.example/tree,Open',
      'p1,pm2_5,7.4,µg/m³,43.65,-79.38,2026-08-01T12:00:00Z,Air station,instrument-observed,https://data.example/air,Open',
    ];
    const parsed = parseEnvironmentalCsv([header, ...rows].join('\n'));
    expect(parsed).toHaveLength(3);
    const summary = summarizeEnvironmentalObservations(parsed);
    expect(summary.find((item) => item.variable === 'tree_canopy_percent')?.mean).toBe(50);
    expect(summary.find((item) => item.variable === 'tree_canopy_percent')?.count).toBe(2);
  });

  it('rejects unknown fields, invalid coordinates and canopy percentages outside 0–100', () => {
    expect(() => parseEnvironmentalCsv([header,
      'x,temperature,12,C,91,-79,2026-01-01,Sensor,instrument-observed,,',
    ].join('\n'))).toThrow(/invalid fields/i);
    expect(() => parseEnvironmentalCsv([header,
      'x,tree_canopy_percent,101,%,43,-79,2026-01-01,Survey,instrument-observed,,',
    ].join('\n'))).toThrow(/between 0 and 100/i);
  });
});
