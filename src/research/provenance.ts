import type { CityState, ScenarioResult } from '../simulation/types';
import type { GeoDataset } from '../geography/openstreetmap';
import type { TransitFeed } from '../geography/gtfs';

export const NEXUS_MODEL_VERSION = 'NEXUS-URBAN-1.1.0';
export const NEXUS_ALGORITHM_VERSIONS = {
  streetNetwork: 'osm-directed-graph/1.1',
  transitSchedule: 'gtfs-csa/1.0',
  environmental: 'morphology-proxy/1.0',
  experiment: 'seeded-counterfactual/1.1',
  validation: 'category-aware-inventory-match/1.0',
} as const;

export interface EnvironmentalSourceProvenance {
  name: string;
  sourceUrl: string;
  licence: string;
  asOfDate: string;
  retrievedAt: string;
  sha256: string;
  recordCount: number;
  metrics: string[];
}

export interface ProvenanceManifest {
  schema: 'nexus-provenance/1.0';
  id: string;
  createdAt: string;
  modelVersion: string;
  algorithmVersions: typeof NEXUS_ALGORITHM_VERSIONS;
  studyArea: string;
  sources: {
    geography: { name: string; source: string; importedAt: string; counts: GeoDataset['stats'] } | null;
    transit: { name: string; sourceUrl: string; licence: string; importedAt: string; sha256: string; timezone: string[] } | null;
    environmental: EnvironmentalSourceProvenance[];
  };
  inputs: {
    studyBounds: GeoDataset['bounds'] | null;
    interventions: string[];
    simulationTick: number;
    experimentScenarioCount: number;
    experimentReplicates: number | null;
    experimentHorizon: number | null;
    baseSeed: number | null;
  };
  fingerprints: { studyData: string; transitFeed: string | null; configuration: string };
  results: {
    simulationMetrics: { traffic: number; commute: number; airQuality: number; livability: number };
    experimentSummaries: Array<{
      scenario: string;
      traffic: number;
      commute: number;
      airQuality: number;
      livability: number;
      replicates: number | null;
      uncertainty?: ScenarioResult['uncertainty'] | null;
    }>;
  };
  interpretation: string[];
}

async function digest(value: unknown): Promise<string> {
  if (!globalThis.crypto?.subtle) throw new Error('SHA-256 is unavailable in this browser; provenance cannot be captured safely.');
  const bytes = new TextEncoder().encode(JSON.stringify(value));
  const result = await globalThis.crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(result)].map((v) => v.toString(16).padStart(2, '0')).join('');
}

export async function createProvenanceManifest(input: {
  state: CityState;
  dataset: GeoDataset | null;
  feed: TransitFeed | null;
  experimentResults: ScenarioResult[] | null;
  experimentSettings?: { replicates: number; horizon: number };
  environmentalSources?: EnvironmentalSourceProvenance[];
}): Promise<ProvenanceManifest> {
  const { state, dataset, feed, experimentResults, experimentSettings, environmentalSources = [] } = input;
  const createdAt = new Date().toISOString();
  const studyIdentity = dataset ? {
    place: dataset.place,
    bounds: dataset.bounds,
    center: dataset.center,
    loadedAt: dataset.loadedAt,
    source: dataset.source ?? 'OpenStreetMap / Overpass',
    nodes: dataset.nodes,
    edges: dataset.edges,
    features: dataset.features.map((feature) => ({ id: feature.id, kind: feature.kind, tags: feature.tags, coordinates: feature.coordinates })),
  } : { place: 'Meridian synthetic model', state: state.tick };
  const config = {
    modelVersion: NEXUS_MODEL_VERSION,
    algorithms: NEXUS_ALGORITHM_VERSIONS,
    interventions: state.interventions.map((item) => item.id).sort(),
    simulationTick: state.tick,
    environmentalSources,
    experimentSettings: {
      replicates: experimentSettings?.replicates ?? null,
      horizon: experimentSettings?.horizon ?? null,
      baseSeed: state.seed,
      resultSets: experimentResults?.map((item) => ({ scenario: item.scenario, replicates: item.replicates ?? null })) ?? [],
    },
  };
  const studyData = await digest(studyIdentity);
  const configuration = await digest(config);
  const metrics = state.metrics;
  return {
    schema: 'nexus-provenance/1.0',
    id: createdAt.replace(/[^0-9]/g, '').slice(0, 17) + '-' + studyData.slice(0, 8),
    createdAt,
    modelVersion: NEXUS_MODEL_VERSION,
    algorithmVersions: NEXUS_ALGORITHM_VERSIONS,
    studyArea: dataset?.place ?? 'Meridian (synthetic)',
    sources: {
      geography: dataset ? {
        name: dataset.place,
        source: dataset.source ?? 'OpenStreetMap / Overpass',
        importedAt: dataset.loadedAt,
        counts: dataset.stats,
      } : null,
      transit: feed ? {
        name: feed.metadata.fileName,
        sourceUrl: feed.metadata.sourceUrl,
        licence: feed.metadata.licence,
        importedAt: feed.metadata.importedAt,
        sha256: feed.metadata.sha256,
        timezone: feed.metadata.agencyTimezones,
      } : null,
      environmental: environmentalSources,
    },
    inputs: {
      studyBounds: dataset?.bounds ?? null,
      interventions: state.interventions.map((item) => item.id),
      simulationTick: state.tick,
      experimentScenarioCount: experimentResults?.length ?? 0,
      experimentReplicates: experimentSettings?.replicates ?? experimentResults?.[0]?.replicates ?? null,
      experimentHorizon: experimentSettings?.horizon ?? null,
      baseSeed: state.seed,
    },
    fingerprints: { studyData, transitFeed: feed?.metadata.sha256 ?? null, configuration },
    results: {
      simulationMetrics: {
        traffic: metrics.traffic, commute: metrics.commute,
        airQuality: metrics.airQuality, livability: metrics.livability,
      },
      experimentSummaries: (experimentResults ?? []).map((item) => ({
        scenario: item.scenario, traffic: item.metrics.traffic, commute: item.metrics.commute,
        airQuality: item.metrics.airQuality, livability: item.metrics.livability,
        replicates: item.replicates ?? null,
        uncertainty: item.uncertainty ?? null,
      })),
    },
    interpretation: [
      'This manifest fingerprints the imported OSM geometry and tags, static GTFS source hash, current intervention state and recorded experiment configuration.',
      'A fingerprint is an integrity identifier, not proof that an upstream source was accurate, complete, current or licensed for a particular use.',
      'Model output remains exploratory. Reproducibility requires retaining the exact source archives and executing the recorded model version.',
      'Environmental source hashes identify the imported response or CSV file. They do not certify the accuracy of the measurement method or provider model.'
      'The environmental model algorithms listed here are morphology proxies unless a separate observed environmental dataset is explicitly imported.',
    ],
  };
}
