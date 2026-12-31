export const NEXUS_MODEL_VERSION = '2.0.0';
export const NEXUS_PROVENANCE_SCHEMA = 'nexus-research-provenance/1.0';

export interface ResearchSourceRecord {
  name: string;
  url: string;
  licence: string;
  asOfDate?: string;
  retrievedAt?: string;
  contentHash?: string;
}

export interface ResearchProvenanceInput {
  modelName: string;
  modelVersion?: string;
  softwareCommit?: string;
  datasetFingerprint: string;
  baseSeed: number;
  settings: Record<string, string | number | boolean | null>;
  sources: ResearchSourceRecord[];
}

export interface ResearchProvenance {
  schema: typeof NEXUS_PROVENANCE_SCHEMA;
  modelName: string;
  modelVersion: string;
  softwareCommit: string;
  datasetFingerprint: string;
  baseSeed: number;
  settings: Record<string, string | number | boolean | null>;
  sources: ResearchSourceRecord[];
  generatedAt: string;
  manifestSha256: string;
}

function stable(value: unknown): string {
  if (Array.isArray(value)) return '[' + value.map(stable).join(',') + ']';
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    return '{' + Object.keys(record).sort().map((key) => JSON.stringify(key) + ':' + stable(record[key])).join(',') + '}';
  }
  return JSON.stringify(value);
}

export async function createResearchProvenance(
  input: ResearchProvenanceInput,
  generatedAt = new Date().toISOString(),
): Promise<ResearchProvenance> {
  if (!input.modelName.trim() || !input.datasetFingerprint.trim() || !Number.isInteger(input.baseSeed) || input.baseSeed < 1) {
    throw new Error('Research provenance requires a model name, dataset fingerprint and positive integer seed.');
  }
  for (const source of input.sources) {
    try { const url = new URL(source.url); if (!['http:', 'https:'].includes(url.protocol)) throw new Error(); }
    catch { throw new Error('Every provenance source needs a valid HTTP or HTTPS URL.'); }
    if (!source.name.trim() || !source.licence.trim() || (source.retrievedAt !== undefined && Number.isNaN(Date.parse(source.retrievedAt)))) {
      throw new Error('Every provenance source needs a name, licence and valid retrieval timestamp.');
    }
  }
  if (!globalThis.crypto?.subtle) throw new Error('Secure SHA-256 provenance hashing is not available in this runtime.');
  const payload: Omit<ResearchProvenance, 'manifestSha256'> = {
    schema: NEXUS_PROVENANCE_SCHEMA,
    modelName: input.modelName,
    modelVersion: input.modelVersion ?? NEXUS_MODEL_VERSION,
    softwareCommit: input.softwareCommit ?? 'unrecorded',
    datasetFingerprint: input.datasetFingerprint,
    baseSeed: input.baseSeed,
    settings: input.settings,
    sources: input.sources,
    generatedAt,
  };
  const digest = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(stable(payload)));
  const manifestSha256 = [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
  return { ...payload, manifestSha256 };
}

export interface NumericExperimentSnapshot {
  id: string;
  label: string;
  modelVersion: string;
  datasetFingerprint: string;
  metrics: Record<string, number>;
}

export function compareExperimentSnapshots(
  baseline: NumericExperimentSnapshot,
  comparison: NumericExperimentSnapshot,
): Array<{ metric: string; baseline: number; comparison: number; absoluteDelta: number; percentDelta: number | null }> {
  const keys = Object.keys(baseline.metrics).filter((key) =>
    Object.prototype.hasOwnProperty.call(comparison.metrics, key),
  ).sort();
  return keys.map((metric) => {
    const a = baseline.metrics[metric];
    const b = comparison.metrics[metric];
    if (!Number.isFinite(a) || !Number.isFinite(b)) throw new Error('Experiment metrics must be finite numbers.');
    return {
      metric, baseline: a, comparison: b,
      absoluteDelta: Number((b - a).toFixed(6)),
      percentDelta: a === 0 ? null : Number(((b - a) / Math.abs(a) * 100).toFixed(4)),
    };
  });
}
