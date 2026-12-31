export type EnvironmentalVariable =
  | 'air_temperature_2m'
  | 'apparent_temperature'
  | 'land_surface_temperature'
  | 'pm2_5'
  | 'pm10'
  | 'nitrogen_dioxide'
  | 'ozone'
  | 'tree_canopy_percent';

export type ObservationBasis = 'instrument-observed' | 'satellite-derived' | 'modelled' | 'reanalysis';

export interface EnvironmentalObservation {
  id: string;
  variable: EnvironmentalVariable;
  value: number;
  unit: string;
  latitude: number;
  longitude: number;
  observedAt: string;
  source: string;
  sourceUrl?: string;
  licence?: string;
  basis: ObservationBasis;
}

export interface ObservationSummary {
  variable: EnvironmentalVariable;
  unit: string;
  count: number;
  mean: number;
  minimum: number;
  maximum: number;
  basis: ObservationBasis[];
  sources: string[];
}

const VARIABLES = new Set<EnvironmentalVariable>([
  'air_temperature_2m', 'apparent_temperature', 'land_surface_temperature',
  'pm2_5', 'pm10', 'nitrogen_dioxide', 'ozone', 'tree_canopy_percent',
]);

function parseCsvLine(line: string): string[] {
  const values: string[] = [];
  let value = '';
  let quoted = false;
  for (let index = 0; index < line.length; index += 1) {
    const char = line[index];
    if (quoted && char === '"' && line[index + 1] === '"') { value += '"'; index += 1; }
    else if (char === '"') quoted = !quoted;
    else if (char === ',' && !quoted) { values.push(value); value = ''; }
    else value += char;
  }
  if (quoted) throw new Error('The environmental CSV contains an unterminated quoted field.');
  values.push(value);
  return values.map((item) => item.trim());
}

/**
 * Imports point observations without guessing what a source measured.
 * Required headers: id,variable,value,unit,latitude,longitude,observed_at,source,basis.
 */
export function parseEnvironmentalCsv(csv: string): EnvironmentalObservation[] {
  if (new TextEncoder().encode(csv).byteLength > 20 * 1024 * 1024) throw new Error('Environmental CSV exceeds the 20 MB import limit.');
  const rows = csv.replace(/^\uFEFF/, '').split(/\r?\n/).filter((line) => line.trim());
  if (rows.length < 2) throw new Error('The environmental CSV needs a header and at least one observation.');
  const headers = parseCsvLine(rows[0]);
  if (new Set(headers).size !== headers.length) throw new Error('The environmental CSV has duplicate column names.');
  const required = ['id', 'variable', 'value', 'unit', 'latitude', 'longitude', 'observed_at', 'source', 'basis'];
  const missing = required.filter((name) => !headers.includes(name));
  if (missing.length) throw new Error('The environmental CSV is missing columns: ' + missing.join(', ') + '.');
  const index = new Map(headers.map((header, i) => [header, i]));
  if (rows.length - 1 > 100_000) throw new Error('Environmental CSV exceeds the 100,000-record import limit.');
  const observations: EnvironmentalObservation[] = [];
  const ids = new Set<string>();
  for (let rowNumber = 1; rowNumber < rows.length; rowNumber += 1) {
    const values = parseCsvLine(rows[rowNumber]);
    const get = (key: string) => values[index.get(key)!] ?? '';
    const variable = get('variable') as EnvironmentalVariable;
    const value = Number(get('value'));
    const latitude = Number(get('latitude'));
    const longitude = Number(get('longitude'));
    const basis = get('basis') as ObservationBasis;
    const id = get('id');
    const unit = get('unit');
    const observedAt = get('observed_at');
    const source = get('source');
    if (!id || ids.has(id) || !VARIABLES.has(variable) || !Number.isFinite(value) ||
        !Number.isFinite(latitude) || Math.abs(latitude) > 90 ||
        !Number.isFinite(longitude) || Math.abs(longitude) > 180 ||
        !unit || !observedAt || Number.isNaN(Date.parse(observedAt)) || !source ||
        !['instrument-observed', 'satellite-derived', 'modelled', 'reanalysis'].includes(basis)) {
      throw new Error('Environmental observation row ' + (rowNumber + 1) + ' contains missing, duplicate, or invalid fields.');
    }
    if (variable === 'tree_canopy_percent' && (value < 0 || value > 100)) {
      throw new Error('Tree canopy percentage must be between 0 and 100 at row ' + (rowNumber + 1) + '.');
    }
    ids.add(id);
    observations.push({
      id, variable, value, unit, latitude, longitude, observedAt, source, basis,
      ...(get('source_url') ? { sourceUrl: get('source_url') } : {}),
      ...(get('licence') ? { licence: get('licence') } : {}),
    });
  }
  return observations;
}

export function summarizeEnvironmentalObservations(
  observations: EnvironmentalObservation[],
): ObservationSummary[] {
  const groups = new Map<EnvironmentalVariable, EnvironmentalObservation[]>();
  for (const item of observations) {
    const group = groups.get(item.variable) ?? [];
    group.push(item);
    groups.set(item.variable, group);
  }
  return [...groups.entries()].map(([variable, items]) => {
    const values = items.map((item) => item.value);
    return {
      variable,
      unit: items[0].unit,
      count: items.length,
      mean: values.reduce((sum, value) => sum + value, 0) / values.length,
      minimum: Math.min(...values),
      maximum: Math.max(...values),
      basis: [...new Set(items.map((item) => item.basis))],
      sources: [...new Set(items.map((item) => item.source))],
    };
  }).sort((a, b) => a.variable.localeCompare(b.variable));
}
