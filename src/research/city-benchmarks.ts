export interface BenchmarkSource {
  name: string;
  url: string;
  licence: string;
  asOfDate: string;
}

export interface BenchmarkObservation {
  id: string;
  predictedMinutes: number;
  observedMinutes: number;
}

export interface CityBenchmarkInput {
  city: string;
  mode: string;
  source: BenchmarkSource;
  modelVersion: string;
  datasetVersion: string;
  baseSeed?: number;
  observations: BenchmarkObservation[];
}

export interface CityBenchmarkReport {
  schema: 'nexus-city-benchmark/1.0';
  benchmarkId: string;
  generatedAt: string;
  city: string;
  mode: string;
  source: BenchmarkSource;
  modelVersion: string;
  datasetVersion: string;
  baseSeed: number;
  sampleCount: number;
  inputFingerprint: string;
  metrics: {
    meanAbsoluteError: number;
    rootMeanSquaredError: number;
    meanBias: number;
    medianAbsoluteError: number;
    meanAbsolutePercentageError: number | null;
    maeConfidenceInterval95: { lower: number; upper: number };
    biasConfidenceInterval95: { lower: number; upper: number };
  };
  limitations: string[];
}

export interface CityBenchmarkCsvRow extends BenchmarkObservation {
  city: string;
  mode: string;
  sourceName: string;
  sourceUrl: string;
  licence: string;
  asOfDate: string;
  modelVersion: string;
  datasetVersion: string;
}

function hash(input: string): string {
  let value = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) value = Math.imul(value ^ input.charCodeAt(i), 0x01000193);
  return 'fnv1a-' + (value >>> 0).toString(16).padStart(8, '0');
}

function percentile(sorted: number[], p: number): number {
  const position = (sorted.length - 1) * p;
  const lower = Math.floor(position);
  const upper = Math.ceil(position);
  return sorted[lower] + (sorted[upper] - sorted[lower]) * (position - lower);
}

function rng(seed: number) {
  let state = seed >>> 0 || 1;
  return () => {
    state ^= state << 13; state ^= state >>> 17; state ^= state << 5;
    return (state >>> 0) / 0x1_0000_0000;
  };
}

function mean(values: number[]): number {
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function bootstrapInterval(values: number[], seed: number): { lower: number; upper: number } {
  const random = rng(seed);
  const samples: number[] = [];
  for (let run = 0; run < 500; run += 1) {
    let total = 0;
    for (let index = 0; index < values.length; index += 1) total += values[Math.floor(random() * values.length)];
    samples.push(total / values.length);
  }
  samples.sort((a, b) => a - b);
  return { lower: Number(percentile(samples, 0.025).toFixed(4)), upper: Number(percentile(samples, 0.975).toFixed(4)) };
}

function validateInput(input: CityBenchmarkInput) {
  if (!input.city.trim() || !input.mode.trim() || !input.modelVersion.trim() || !input.datasetVersion.trim()) {
    throw new Error('City, mode, model version and dataset version are required.');
  }
  if (!input.source.name.trim() || !input.source.url.trim() || !input.source.licence.trim() ||
      !/^\d{4}-\d{2}-\d{2}$/.test(input.source.asOfDate) || Number.isNaN(Date.parse(input.source.asOfDate))) {
    throw new Error('Benchmark source name, URL, licence and ISO as-of date are required.');
  }
  try { const url = new URL(input.source.url); if (!['http:', 'https:'].includes(url.protocol)) throw new Error(); }
  catch { throw new Error('Benchmark source URL must be a valid HTTP or HTTPS URL.'); }
  if (!Array.isArray(input.observations) || input.observations.length < 2 || input.observations.length > 100_000) {
    throw new Error('A benchmark requires between 2 and 100,000 matched observations.');
  }
  const ids = new Set<string>();
  for (const item of input.observations) {
    if (!item.id.trim() || ids.has(item.id) || !Number.isFinite(item.predictedMinutes) ||
        !Number.isFinite(item.observedMinutes) || item.predictedMinutes < 0 || item.observedMinutes <= 0) {
      throw new Error('Benchmark observations require unique IDs, non-negative predictions and positive observed travel times.');
    }
    ids.add(item.id);
  }
}

/** Computes error only over matched, independent observations supplied by the researcher. */
export function runCityBenchmark(input: CityBenchmarkInput, generatedAt = new Date().toISOString()): CityBenchmarkReport {
  validateInput(input);
  const errors = input.observations.map((item) => item.predictedMinutes - item.observedMinutes);
  const absolute = errors.map(Math.abs);
  const squared = errors.map((value) => value * value);
  const sortedAbsolute = [...absolute].sort((a, b) => a - b);
  const inputFingerprint = hash(JSON.stringify({
    city: input.city, mode: input.mode, source: input.source, modelVersion: input.modelVersion,
    datasetVersion: input.datasetVersion, observations: [...input.observations].sort((a, b) => a.id.localeCompare(b.id)),
  }));
  const baseSeed = input.baseSeed ?? 20261231;
  const seed = baseSeed ^ parseInt(inputFingerprint.slice(-8), 16);
  const mae = mean(absolute);
  const bias = mean(errors);
  const mapeValues = input.observations.filter((item) => item.observedMinutes > 0)
    .map((item) => Math.abs(item.predictedMinutes - item.observedMinutes) / item.observedMinutes * 100);
  return {
    schema: 'nexus-city-benchmark/1.0',
    benchmarkId: hash(input.city + '|' + input.mode + '|' + inputFingerprint),
    generatedAt,
    city: input.city,
    mode: input.mode,
    source: { ...input.source },
    modelVersion: input.modelVersion,
    datasetVersion: input.datasetVersion,
    baseSeed,
    sampleCount: input.observations.length,
    inputFingerprint,
    metrics: {
      meanAbsoluteError: Number(mae.toFixed(4)),
      rootMeanSquaredError: Number(Math.sqrt(mean(squared)).toFixed(4)),
      meanBias: Number(bias.toFixed(4)),
      medianAbsoluteError: Number(percentile(sortedAbsolute, 0.5).toFixed(4)),
      meanAbsolutePercentageError: mapeValues.length ? Number(mean(mapeValues).toFixed(4)) : null,
      maeConfidenceInterval95: bootstrapInterval(absolute, seed),
      biasConfidenceInterval95: bootstrapInterval(errors, seed ^ 0x9e3779b9),
    },
    limitations: [
      'Metrics describe agreement with the supplied reference sample and its source definition, geography, time window and sampling design.',
      'Bootstrap intervals describe sampling variability within the supplied matched records; they do not correct selection bias or source measurement error.',
      'Comparisons across cities are valid only when travel mode, trip definitions, observation periods, units and matching rules are comparable.',
    ],
  };
}

export function parseCityBenchmarkCsv(csv: string): CityBenchmarkReport[] {
  if (new TextEncoder().encode(csv).byteLength > 25 * 1024 * 1024) throw new Error('Benchmark CSV exceeds the 25 MB import limit.');
  const lines = csv.replace(/^\uFEFF/, '').split(/\r?\n/).filter((line) => line.trim());
  if (lines.length < 3 || lines.length > 100_001) throw new Error('Benchmark CSV requires a header and 2–100,000 observations.');
  const parseLine = (line: string) => {
    const fields: string[] = []; let current = ''; let quoted = false;
    for (let i = 0; i < line.length; i += 1) {
      const ch = line[i];
      if (quoted && ch === '"' && line[i + 1] === '"') { current += '"'; i += 1; }
      else if (ch === '"') quoted = !quoted;
      else if (ch === ',' && !quoted) { fields.push(current.trim()); current = ''; }
      else current += ch;
    }
    if (quoted) throw new Error('Benchmark CSV contains an unterminated quoted value.');
    fields.push(current.trim()); return fields;
  };
  const headers = parseLine(lines[0]);
  if (new Set(headers).size !== headers.length) throw new Error('Benchmark CSV has duplicate headers.');
  const required = ['city', 'observation_id', 'mode', 'predicted_minutes', 'observed_minutes', 'source_name', 'source_url', 'licence', 'as_of_date', 'model_version', 'dataset_version'];
  const missing = required.filter((key) => !headers.includes(key));
  if (missing.length) throw new Error('Benchmark CSV is missing columns: ' + missing.join(', ') + '.');
  const groups = new Map<string, { metadata: Record<string, string>; observations: BenchmarkObservation[] }>();
  for (let line = 1; line < lines.length; line += 1) {
    const values = parseLine(lines[line]);
    const row = Object.fromEntries(headers.map((header, i) => [header, values[i] ?? ''])) as Record<string, string>;
    const city = row.city.trim(); const mode = row.mode.trim();
    const key = city + '|' + mode;
    const metadata = {
      source_name: row.source_name, source_url: row.source_url, licence: row.licence,
      as_of_date: row.as_of_date, model_version: row.model_version, dataset_version: row.dataset_version,
    };
    const prior = groups.get(key);
    if (prior && JSON.stringify(prior.metadata) !== JSON.stringify(metadata)) {
      throw new Error('Source and model metadata must be consistent within each city/mode benchmark group.');
    }
    const group: { metadata: Record<string, string>; observations: BenchmarkObservation[] } =
      prior ?? { metadata, observations: [] };
    group.observations.push({
      id: row.observation_id,
      predictedMinutes: Number(row.predicted_minutes),
      observedMinutes: Number(row.observed_minutes),
    });
    groups.set(key, group);
  }
  return [...groups.entries()].map(([key, group]) => {
    const [city, mode] = key.split('|');
    return runCityBenchmark({
      city, mode,
      source: { name: group.metadata.source_name, url: group.metadata.source_url, licence: group.metadata.licence, asOfDate: group.metadata.as_of_date },
      modelVersion: group.metadata.model_version,
      datasetVersion: group.metadata.dataset_version,
      observations: group.observations,
    });
  }).sort((a, b) => a.city.localeCompare(b.city) || a.mode.localeCompare(b.mode));
}

export function compareCityBenchmarks(
  previous: CityBenchmarkReport[],
  current: CityBenchmarkReport[],
): Array<{ benchmarkId: string; city: string; mode: string; previousMae: number; currentMae: number; maeDelta: number; previousFingerprint: string; currentFingerprint: string }> {
  const old = new Map(previous.map((report) => [report.city + '|' + report.mode, report]));
  return current.flatMap((report) => {
    const prior = old.get(report.city + '|' + report.mode);
    if (!prior) return [];
    return [{
      benchmarkId: report.benchmarkId, city: report.city, mode: report.mode,
      previousMae: prior.metrics.meanAbsoluteError,
      currentMae: report.metrics.meanAbsoluteError,
      maeDelta: Number((report.metrics.meanAbsoluteError - prior.metrics.meanAbsoluteError).toFixed(4)),
      previousFingerprint: prior.inputFingerprint,
      currentFingerprint: report.inputFingerprint,
    }];
  });
}
