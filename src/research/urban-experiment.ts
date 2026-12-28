import type { AgentProfile, InterventionId } from '../simulation/types';
import { chooseAgentMode, createAgentProfile } from '../simulation/agent-behaviour';
import { representativePoint } from '../geography/openstreetmap';
import type { GeoDataset } from '../geography/openstreetmap';

export type NetworkMetricKey =
  | 'meanTravelTimeMin'
  | 'medianTravelTimeMin'
  | 'walkingSharePct'
  | 'transitSharePct'
  | 'carSharePct'
  | 'meanDistanceKm'
  | 'unroutedSharePct'
  | 'congestionIndex';

export interface NetworkMetrics {
  meanTravelTimeMin: number;
  medianTravelTimeMin: number;
  walkingSharePct: number;
  transitSharePct: number;
  carSharePct: number;
  meanDistanceKm: number;
  unroutedSharePct: number;
  congestionIndex: number;
}

export interface MetricSummary {
  mean: number;
  standardDeviation: number;
  min: number;
  max: number;
  sampleCount: number;
  /** t-based interval for the replicate mean; it is conditional on this model design. */
  confidenceInterval95: { lower: number; upper: number } | null;
}

export type ZoneId = 'north-west' | 'north-east' | 'south-west' | 'south-east';

export interface ZoneSummary {
  zone: ZoneId;
  trips: number;
  meanTravelTimeMin: MetricSummary;
  walkingSharePct: MetricSummary;
  carSharePct: MetricSummary;
}

export interface NetworkScenarioResult {
  id: string;
  name: string;
  interventions: InterventionId[];
  metrics: Record<NetworkMetricKey, MetricSummary>;
  replicateMetrics: NetworkMetrics[];
  zones: ZoneSummary[];
}

export interface CounterfactualResult {
  scenarioId: string;
  scenarioName: string;
  deltas: Record<NetworkMetricKey, MetricSummary>;
  pairedDeltas: Record<NetworkMetricKey, number[]>;
}

export interface SensitivityPoint {
  parameterValue: number;
  meanTravelTimeMin: MetricSummary;
  walkingSharePct: MetricSummary;
  carSharePct: MetricSummary;
}

export interface SensitivityResult {
  id: 'policy-response' | 'congestion-response' | 'assumed-car-speed';
  label: string;
  unit: string;
  low: SensitivityPoint;
  nominal: SensitivityPoint;
  high: SensitivityPoint;
}

export interface NetworkExperimentReport {
  schemaVersion: 'nexus-network-report/1.1';
  generatedAt: string;
  dataset: {
    place: string;
    loadedAt: string;
    fingerprint: string;
    bounds: GeoDataset['bounds'];
    counts: GeoDataset['stats'];
    attribution: string;
  };
  settings: {
    replicates: number;
    agentsPerReplicate: number;
    baseSeed: number;
    replicateSeeds: number[];
    policyResponse: number;
    congestionResponse: number;
    assumedCarSpeedKph: number;
    assumedTransitSpeedKph: number;
    assumedWalkSpeedKph: number;
    demandSamplingModel: 'uniform' | 'built-form-proxy';
    demandFeaturesUsed: number;
  };
  methodology: string[];
  scenarios: NetworkScenarioResult[];
  counterfactuals: CounterfactualResult[];
  sensitivity: SensitivityResult[];
}

export interface NetworkExperimentOptions {
  replicates: number;
  agentsPerReplicate: number;
  baseSeed: number;
  demandSamplingModel?: 'uniform' | 'built-form-proxy';
}

const POLICY_PORTFOLIOS: { id: string; name: string; interventions: InterventionId[] }[] = [
  { id: 'baseline', name: 'No new policy', interventions: [] },
  { id: 'transit-priority', name: 'Transit priority', interventions: ['rapid-transit'] },
  { id: 'people-first', name: 'People-first streets', interventions: ['pedestrian-core'] },
  { id: 'green-proximity', name: 'Green + mixed use', interventions: ['green-network', 'mixed-use'] },
  { id: 'integrated', name: 'Integrated package', interventions: ['rapid-transit', 'pedestrian-core', 'mixed-use', 'green-network', 'congestion-pricing'] },
];

const METRIC_KEYS: NetworkMetricKey[] = [
  'meanTravelTimeMin', 'medianTravelTimeMin', 'walkingSharePct', 'transitSharePct',
  'carSharePct', 'meanDistanceKm', 'unroutedSharePct', 'congestionIndex',
];

const DEFAULT_SETTINGS = {
  policyResponse: 1,
  congestionResponse: 1,
  assumedCarSpeedKph: 28,
  assumedTransitSpeedKph: 20,
  assumedWalkSpeedKph: 4.5,
};

interface RouteSegment {
  key: string;
  distanceM: number;
  highway: string;
}

interface RoutePath {
  segments: RouteSegment[];
  distanceM: number;
}

interface GraphEdge {
  to: string;
  cost: number;
  segment: RouteSegment;
}

type Graph = Map<string, GraphEdge[]>;

interface TripTemplate {
  profile: AgentProfile;
  roll: number;
  origin: { id: string; lat: number; lon: number };
  destination: { id: string; lat: number; lon: number };
  zone: ZoneId;
  walkPath: RoutePath | null;
  roadPath: RoutePath | null;
}

interface ReplicatePopulation {
  trips: TripTemplate[];
  seed: number;
}

interface ZoneRun {
  trips: number;
  times: number[];
  walking: number;
  cars: number;
}

interface InternalRun {
  metrics: NetworkMetrics;
  zones: Record<ZoneId, { trips: number; meanTravelTimeMin: number; walkingSharePct: number; carSharePct: number }>;
}

function seededRandom(seed: number): () => number {
  let state = seed >>> 0 || 1;
  return () => {
    state = (state + 0x6D2B79F5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

function round(value: number, digits = 3): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

function mean(values: number[]): number {
  return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : 0;
}

function sampleDeviation(values: number[], average = mean(values)): number {
  if (values.length < 2) return 0;
  const variance = values.reduce((sum, value) => sum + (value - average) ** 2, 0) / (values.length - 1);
  return Math.sqrt(variance);
}

function tCritical95(sampleCount: number): number {
  // Two-sided 95% Student-t critical values for 1–31 degrees of freedom.
  const values = [
    0, 12.706, 4.303, 3.182, 2.776, 2.571, 2.447, 2.365, 2.306, 2.262,
    2.228, 2.201, 2.179, 2.160, 2.145, 2.131, 2.120, 2.110, 2.101, 2.093,
    2.086, 2.080, 2.074, 2.069, 2.064, 2.060, 2.056, 2.052, 2.048, 2.045,
    2.042, 2.040,
  ];
  return values[sampleCount - 1] ?? 1.96;
}

function summarize(values: number[]): MetricSummary {
  if (!values.length) {
    return { mean: 0, standardDeviation: 0, min: 0, max: 0, sampleCount: 0, confidenceInterval95: null };
  }
  const average = mean(values);
  const deviation = sampleDeviation(values, average);
  const halfWidth = values.length > 1 ? tCritical95(values.length) * deviation / Math.sqrt(values.length) : 0;
  return {
    mean: round(average),
    standardDeviation: round(deviation),
    min: round(Math.min(...values)),
    max: round(Math.max(...values)),
    sampleCount: values.length,
    confidenceInterval95: values.length > 1
      ? { lower: round(average - halfWidth), upper: round(average + halfWidth) }
      : null,
  };
}

function median(values: number[]): number {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

function metricRecord(values: NetworkMetrics[]): Record<NetworkMetricKey, MetricSummary> {
  const result = {} as Record<NetworkMetricKey, MetricSummary>;
  for (const key of METRIC_KEYS) result[key] = summarize(values.map((sample) => sample[key]));
  return result;
}

function edgeMultiplier(highway: string, mode: 'walk' | 'road'): number {
  if (mode === 'walk') {
    if (highway === 'motorway' || highway === 'motorway_link') return Infinity;
    const preferred = ['footway', 'pedestrian', 'path', 'steps', 'living_street', 'residential', 'service'];
    const index = preferred.indexOf(highway);
    return index >= 0 ? 0.74 + index * 0.04 : 1.18;
  }
  if (['footway', 'pedestrian', 'path', 'steps', 'cycleway', 'bridleway'].includes(highway)) return Infinity;
  const preferred = ['motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'residential', 'service'];
  const index = preferred.indexOf(highway);
  return index >= 0 ? 0.82 + index * 0.055 : 1.3;
}

function buildGraph(dataset: GeoDataset, mode: 'walk' | 'road'): Graph {
  const graph: Graph = new Map(dataset.nodes.map((node) => [node.id, []]));
  for (const edge of dataset.edges) {
    const multiplier = edgeMultiplier(edge.highway, mode);
    if (!Number.isFinite(multiplier)) continue;
    const segment: RouteSegment = {
      key: edge.from + '>' + edge.to,
      distanceM: edge.distanceM,
      highway: edge.highway,
    };
    graph.get(edge.from)?.push({
      to: edge.to,
      cost: edge.distanceM * multiplier,
      segment,
    });
  }
  return graph;
}

class MinHeap {
  private values: { id: string; score: number }[] = [];

  push(item: { id: string; score: number }): void {
    this.values.push(item);
    let index = this.values.length - 1;
    while (index > 0) {
      const parent = Math.floor((index - 1) / 2);
      if (this.values[parent].score <= item.score) break;
      this.values[index] = this.values[parent];
      index = parent;
    }
    this.values[index] = item;
  }

  pop(): { id: string; score: number } | undefined {
    if (!this.values.length) return undefined;
    const first = this.values[0];
    const last = this.values.pop()!;
    if (this.values.length) {
      let index = 0;
      while (true) {
        const left = index * 2 + 1;
        const right = left + 1;
        if (left >= this.values.length) break;
        const child = right < this.values.length && this.values[right].score < this.values[left].score ? right : left;
        if (this.values[child].score >= last.score) break;
        this.values[index] = this.values[child];
        index = child;
      }
      this.values[index] = last;
    }
    return first;
  }
}

function shortestPath(graph: Graph, start: string, destination: string): RoutePath | null {
  if (start === destination) return { segments: [], distanceM: 0 };
  if (!graph.has(start) || !graph.has(destination)) return null;

  const distances = new Map<string, number>([[start, 0]]);
  const previous = new Map<string, { from: string; segment: RouteSegment }>();
  const queue = new MinHeap();
  queue.push({ id: start, score: 0 });

  while (true) {
    const current = queue.pop();
    if (!current) break;
    const best = distances.get(current.id);
    if (best === undefined || current.score > best) continue;
    if (current.id === destination) break;
    for (const edge of graph.get(current.id) ?? []) {
      const candidate = current.score + edge.cost;
      if (candidate >= (distances.get(edge.to) ?? Infinity)) continue;
      distances.set(edge.to, candidate);
      previous.set(edge.to, { from: current.id, segment: edge.segment });
      queue.push({ id: edge.to, score: candidate });
    }
  }

  if (!previous.has(destination)) return null;
  const segments: RouteSegment[] = [];
  let cursor = destination;
  while (cursor !== start) {
    const step = previous.get(cursor);
    if (!step) return null;
    segments.push(step.segment);
    cursor = step.from;
  }
  segments.reverse();
  return {
    segments,
    distanceM: segments.reduce((sum, segment) => sum + segment.distanceM, 0),
  };
}

function zoneFor(lat: number, lon: number, center: GeoDataset['center']): ZoneId {
  const north = lat >= center.lat;
  const east = lon >= center.lon;
  if (north && !east) return 'north-west';
  if (north && east) return 'north-east';
  if (!north && !east) return 'south-west';
  return 'south-east';
}

interface DemandWeights {
  origin: number[];
  destination: number[];
  featureCount: number;
  usedBuiltFormProxy: boolean;
}

/**
 * Builds a transparent local activity proxy from OSM buildings and amenities.
 * It is not population, employment, land-use, or trip-survey data.
 */
function makeDemandWeights(dataset: GeoDataset, nodes: GeoDataset['nodes']): DemandWeights {
  const radiusM = 250;
  const buckets = new Map<string, Array<{ x: number; y: number; kind: 'building' | 'amenity' }>>();
  let featureCount = 0;
  const project = (lat: number, lon: number) => ({
    x: (lon - dataset.center.lon) * 111_320 * Math.cos(dataset.center.lat * Math.PI / 180),
    y: (lat - dataset.center.lat) * 110_574,
  });
  for (const feature of dataset.features) {
    if (feature.kind !== 'building' && feature.kind !== 'amenity') continue;
    const point = representativePoint(feature);
    if (!point) continue;
    const xy = project(point.lat, point.lon);
    const key = Math.floor(xy.x / radiusM) + ':' + Math.floor(xy.y / radiusM);
    const bucket = buckets.get(key) ?? [];
    bucket.push({ ...xy, kind: feature.kind });
    buckets.set(key, bucket);
    featureCount += 1;
  }

  const origin: number[] = [];
  const destination: number[] = [];
  nodes.forEach((node) => {
    const position = project(node.lat, node.lon);
    const baseX = Math.floor(position.x / radiusM);
    const baseY = Math.floor(position.y / radiusM);
    let buildings = 0;
    let amenities = 0;
    for (let dx = -1; dx <= 1; dx += 1) {
      for (let dy = -1; dy <= 1; dy += 1) {
        for (const feature of buckets.get((baseX + dx) + ':' + (baseY + dy)) ?? []) {
          if (Math.hypot(position.x - feature.x, position.y - feature.y) > radiusM) continue;
          if (feature.kind === 'building') buildings += 1;
          else amenities += 1;
        }
      }
    }
    // Small positive floors keep low-mapped-coverage areas sampleable.
    origin.push(1 + Math.min(12, buildings) * 0.2 + Math.min(10, amenities) * 0.12);
    destination.push(1 + Math.min(10, amenities) * 0.45 + Math.min(8, buildings) * 0.06);
  });
  return { origin, destination, featureCount, usedBuiltFormProxy: featureCount > 0 };
}

function weightedPick<T>(items: T[], weights: number[], random: () => number): T {
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  let threshold = random() * total;
  for (let index = 0; index < items.length; index += 1) {
    threshold -= weights[index];
    if (threshold <= 0) return items[index];
  }
  return items[items.length - 1];
}

function makePopulation(
  dataset: GeoDataset,
  walkGraph: Graph,
  roadGraph: Graph,
  seed: number,
  agents: number,
  demandSamplingModel: 'uniform' | 'built-form-proxy',
  preparedDemandWeights: DemandWeights,
): ReplicatePopulation {
  const random = seededRandom(seed);
  const nodes = dataset.nodes.filter((node) => (walkGraph.get(node.id)?.length ?? 0) + (roadGraph.get(node.id)?.length ?? 0) > 0);
  if (nodes.length < 2) throw new Error('The imported map does not contain enough connected street nodes for an experiment.');
  const demandWeights = preparedDemandWeights;
  const weighted = demandSamplingModel === 'built-form-proxy' && demandWeights.usedBuiltFormProxy;
  const originWeights = weighted ? demandWeights.origin : nodes.map(() => 1);
  const destinationWeights = weighted ? demandWeights.destination : nodes.map(() => 1);
  const pickOrigin = () => weightedPick(nodes, originWeights, random);
  const pickDestination = () => weightedPick(nodes, destinationWeights, random);

  const trips: TripTemplate[] = [];
  for (let index = 0; index < agents; index += 1) {
    let origin = pickOrigin();
    let destination = pickDestination();
    let walkPath: RoutePath | null = null;
    let roadPath: RoutePath | null = null;
    for (let attempt = 0; attempt < 24; attempt += 1) {
      walkPath = null;
      roadPath = null;
      if (origin.id === destination.id) {
        if (attempt < 23) {
          destination = pickDestination();
          continue;
        }
        break;
      }
      walkPath = shortestPath(walkGraph, origin.id, destination.id);
      roadPath = shortestPath(roadGraph, origin.id, destination.id);
      if (walkPath || roadPath) break;
      if (attempt < 23) {
        origin = pickOrigin();
        destination = pickDestination();
      }
    }
    const generated = createAgentProfile(Math.floor(random() * 0x7fffffff) + 1);
    const profile = generated.profile;
    const roll = random();
    trips.push({
      profile,
      roll,
      origin,
      destination,
      zone: zoneFor(origin.lat, origin.lon, dataset.center),
      walkPath,
      roadPath,
    });
  }
  if (!trips.some((trip) => trip.walkPath || trip.roadPath)) {
    throw new Error('No connected origin–destination routes could be found in this map extract. Load a larger neighbourhood or a denser street extract.');
  }
  return { trips, seed };
}

function evaluatePopulation(
  population: ReplicatePopulation,
  interventions: InterventionId[],
  policyResponse: number,
  congestionResponse: number,
  assumedCarSpeedKph: number,
): InternalRun {
  const selected = population.trips.map((trip) => {
    let mode = chooseAgentMode(trip.profile, interventions, trip.roll, policyResponse);
    let path = mode === 'walk' ? trip.walkPath : trip.roadPath;
    if (!path) {
      if (trip.walkPath) { mode = 'walk'; path = trip.walkPath; }
      else if (trip.roadPath) { mode = 'car'; path = trip.roadPath; }
    }
    return { trip, mode, path };
  });

  const edgeRouteLoads = new Map<string, number>();
  for (const item of selected) {
    if (item.mode !== 'car' || !item.path) continue;
    for (const segment of item.path.segments) {
      edgeRouteLoads.set(segment.key, (edgeRouteLoads.get(segment.key) ?? 0) + 1);
    }
  }

  const times: number[] = [];
  const distances: number[] = [];
  let walking = 0;
  let transit = 0;
  let cars = 0;
  let unreachable = 0;
  let congestionTotal = 0;
  const zoneRuns: Record<ZoneId, ZoneRun> = {
    'north-west': { trips: 0, times: [], walking: 0, cars: 0 },
    'north-east': { trips: 0, times: [], walking: 0, cars: 0 },
    'south-west': { trips: 0, times: [], walking: 0, cars: 0 },
    'south-east': { trips: 0, times: [], walking: 0, cars: 0 },
  };

  for (const item of selected) {
    const zone = item.trip.zone;
    if (!item.path) {
      unreachable += 1;
      continue;
    }
    zoneRuns[zone].trips += 1;
    if (item.mode === 'walk') walking += 1;
    else if (item.mode === 'transit') transit += 1;
    else cars += 1;

    const speed = item.mode === 'walk' ? DEFAULT_SETTINGS.assumedWalkSpeedKph
      : item.mode === 'transit' ? DEFAULT_SETTINGS.assumedTransitSpeedKph
        : assumedCarSpeedKph;
    const edgeFactors = item.mode === 'car'
      ? item.path.segments.map((segment) => 1 + Math.max(0, (edgeRouteLoads.get(segment.key) ?? 0) - 1) * 0.025 * congestionResponse)
      : item.mode === 'transit'
        ? item.path.segments.map((segment) => 1 + Math.max(0, (edgeRouteLoads.get(segment.key) ?? 0) - 1) * 0.009 * congestionResponse)
        : [];
    const congestionFactor = edgeFactors.length ? mean(edgeFactors) : 1;
    congestionTotal += congestionFactor;
    const distanceKm = item.path.distanceM / 1000;
    const travelTime = speed > 0 ? distanceKm / speed * 60 * congestionFactor : 0;
    times.push(travelTime);
    distances.push(distanceKm);
    zoneRuns[zone].times.push(travelTime);
    if (item.mode === 'walk') zoneRuns[zone].walking += 1;
    if (item.mode === 'car') zoneRuns[zone].cars += 1;
  }

  const completed = population.trips.length - unreachable;
  const metrics: NetworkMetrics = {
    meanTravelTimeMin: round(mean(times)),
    medianTravelTimeMin: round(median(times)),
    walkingSharePct: round(walking / Math.max(1, completed) * 100),
    transitSharePct: round(transit / Math.max(1, completed) * 100),
    carSharePct: round(cars / Math.max(1, completed) * 100),
    meanDistanceKm: round(mean(distances)),
    unroutedSharePct: round(unreachable / Math.max(1, population.trips.length) * 100),
    congestionIndex: round(Math.max(0, congestionTotal / Math.max(1, completed) - 1) * 100),
  };

  const zoneResults = {} as InternalRun['zones'];
  for (const [zone, run] of Object.entries(zoneRuns) as [ZoneId, ZoneRun][]) {
    const successful = run.times.length;
    zoneResults[zone] = {
      trips: run.trips,
      meanTravelTimeMin: round(mean(run.times)),
      walkingSharePct: round(run.walking / Math.max(1, successful) * 100),
      carSharePct: round(run.cars / Math.max(1, successful) * 100),
    };
  }
  return { metrics: metrics, zones: zoneResults };
}

function summariseZones(runs: InternalRun[]): ZoneSummary[] {
  const zones: ZoneId[] = ['north-west', 'north-east', 'south-west', 'south-east'];
  return zones.map((zone) => {
    const samples = runs.map((run) => run.zones[zone]).filter((item) => item.trips > 0);
    return {
      zone,
      trips: Math.round(mean(samples.map((item) => item.trips))),
      meanTravelTimeMin: summarize(samples.map((item) => item.meanTravelTimeMin)),
      walkingSharePct: summarize(samples.map((item) => item.walkingSharePct)),
      carSharePct: summarize(samples.map((item) => item.carSharePct)),
    };
  });
}

function buildScenarioResult(
  portfolio: typeof POLICY_PORTFOLIOS[number],
  runs: InternalRun[],
): NetworkScenarioResult {
  return {
    id: portfolio.id,
    name: portfolio.name,
    interventions: portfolio.interventions,
    metrics: metricRecord(runs.map((run) => run.metrics)),
    replicateMetrics: runs.map((run) => run.metrics),
    zones: summariseZones(runs),
  };
}

function pairedCounterfactuals(scenarios: NetworkScenarioResult[]): CounterfactualResult[] {
  const baseline = scenarios.find((scenario) => scenario.id === 'baseline');
  if (!baseline) return [];
  return scenarios.filter((scenario) => scenario.id !== 'baseline').map((scenario) => {
    const pairedDeltas = {} as Record<NetworkMetricKey, number[]>;
    const deltas = {} as Record<NetworkMetricKey, MetricSummary>;
    for (const key of METRIC_KEYS) {
      pairedDeltas[key] = scenario.replicateMetrics.map((sample, index) => round(sample[key] - baseline.replicateMetrics[index][key]));
      deltas[key] = summarize(pairedDeltas[key]);
    }
    return { scenarioId: scenario.id, scenarioName: scenario.name, deltas, pairedDeltas };
  });
}

function sensitivityPoint(value: number, runs: InternalRun[]): SensitivityPoint {
  return {
    parameterValue: value,
    meanTravelTimeMin: summarize(runs.map((run) => run.metrics.meanTravelTimeMin)),
    walkingSharePct: summarize(runs.map((run) => run.metrics.walkingSharePct)),
    carSharePct: summarize(runs.map((run) => run.metrics.carSharePct)),
  };
}

function calculateFingerprint(dataset: GeoDataset): string {
  let hash = 2166136261;
  const input = dataset.nodes.map((node) => node.id + ':' + node.lat.toFixed(6) + ':' + node.lon.toFixed(6)).sort().join('|') + '::' +
    dataset.edges.map((edge) => edge.from + '>' + edge.to + ':' + edge.distanceM.toFixed(2) + ':' + edge.highway).sort().join('|') + '::' +
    dataset.features.map((feature) => feature.id + ':' + feature.kind + ':' +
      Object.entries(feature.tags).sort(([a], [b]) => a.localeCompare(b)).map(([key, value]) => key + '=' + value).join(',') + ':' +
      feature.coordinates.map((point) => point[0].toFixed(6) + ',' + point[1].toFixed(6)).join(';')).sort().join('|');
  for (let index = 0; index < input.length; index += 1) {
    hash ^= input.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return 'fnv1a-' + (hash >>> 0).toString(16).padStart(8, '0');
}

export function runUrbanNetworkExperiment(
  dataset: GeoDataset,
  options: NetworkExperimentOptions,
): NetworkExperimentReport {
  if (!dataset || !Array.isArray(dataset.nodes) || !Array.isArray(dataset.edges)) {
    throw new TypeError('A valid OpenStreetMap street-network extract is required.');
  }
  if (dataset.nodes.length < 2 || dataset.edges.length < 2) {
    throw new RangeError('The imported map is too small to support a network experiment.');
  }
  if (!Number.isInteger(options.replicates) || options.replicates < 4 || options.replicates > 32) {
    throw new RangeError('Replicates must be an integer between 4 and 32.');
  }
  if (!Number.isInteger(options.agentsPerReplicate) || options.agentsPerReplicate < 8 || options.agentsPerReplicate > 96) {
    throw new RangeError('Agents per replicate must be an integer between 8 and 96.');
  }
  if (!Number.isInteger(options.baseSeed) || options.baseSeed < 1) {
    throw new RangeError('The experiment seed must be a positive integer.');
  }
  const demandSamplingModel = options.demandSamplingModel ?? 'built-form-proxy';
  if (demandSamplingModel !== 'uniform' && demandSamplingModel !== 'built-form-proxy') {
    throw new RangeError('Choose either built-form-proxy or uniform demand sampling.');
  }

  const walkGraph = buildGraph(dataset, 'walk');
  const roadGraph = buildGraph(dataset, 'road');
  const demandNodes = dataset.nodes.filter((node) =>
    (walkGraph.get(node.id)?.length ?? 0) + (roadGraph.get(node.id)?.length ?? 0) > 0
  );
  const demandWeights = makeDemandWeights(dataset, demandNodes);
  const populations = Array.from({ length: options.replicates }, (_, index) => {
    const seed = (options.baseSeed + Math.imul(index, 0x9e3779b9)) >>> 0 || 1;
    return makePopulation(dataset, walkGraph, roadGraph, seed, options.agentsPerReplicate, demandSamplingModel, demandWeights);
  });

  const scenarioRuns = POLICY_PORTFOLIOS.map((portfolio) => ({
    portfolio,
    runs: populations.map((population) => evaluatePopulation(
      population,
      portfolio.interventions,
      DEFAULT_SETTINGS.policyResponse,
      DEFAULT_SETTINGS.congestionResponse,
      DEFAULT_SETTINGS.assumedCarSpeedKph,
    )),
  }));
  const scenarios = scenarioRuns.map(({ portfolio, runs }) => buildScenarioResult(portfolio, runs));
  const counterfactuals = pairedCounterfactuals(scenarios);

  const integrated = POLICY_PORTFOLIOS.find((portfolio) => portfolio.id === 'integrated')!;
  const sensitivity: SensitivityResult[] = [
    {
      id: 'policy-response',
      label: 'Policy responsiveness',
      unit: '×',
      low: sensitivityPoint(0.5, populations.map((population) => evaluatePopulation(population, integrated.interventions, 0.5, 1, 28))),
      nominal: sensitivityPoint(1, scenarioRuns.find((item) => item.portfolio.id === 'integrated')!.runs),
      high: sensitivityPoint(1.5, populations.map((population) => evaluatePopulation(population, integrated.interventions, 1.5, 1, 28))),
    },
    {
      id: 'congestion-response',
      label: 'Congestion penalty',
      unit: '×',
      low: sensitivityPoint(0.5, populations.map((population) => evaluatePopulation(population, integrated.interventions, 1, 0.5, 28))),
      nominal: sensitivityPoint(1, scenarioRuns.find((item) => item.portfolio.id === 'integrated')!.runs),
      high: sensitivityPoint(1.5, populations.map((population) => evaluatePopulation(population, integrated.interventions, 1, 1.5, 28))),
    },
    {
      id: 'assumed-car-speed',
      label: 'Assumed car speed',
      unit: 'km/h',
      low: sensitivityPoint(20, populations.map((population) => evaluatePopulation(population, integrated.interventions, 1, 1, 20))),
      nominal: sensitivityPoint(28, scenarioRuns.find((item) => item.portfolio.id === 'integrated')!.runs),
      high: sensitivityPoint(36, populations.map((population) => evaluatePopulation(population, integrated.interventions, 1, 1, 36))),
    },
  ];

  return {
    schemaVersion: 'nexus-network-report/1.1',
    generatedAt: new Date().toISOString(),
    dataset: {
      place: dataset.place,
      loadedAt: dataset.loadedAt,
      fingerprint: calculateFingerprint(dataset),
      bounds: dataset.bounds,
      counts: dataset.stats,
      attribution: '© OpenStreetMap contributors',
    },
    settings: {
      replicates: options.replicates,
      agentsPerReplicate: options.agentsPerReplicate,
      baseSeed: options.baseSeed,
      replicateSeeds: populations.map((population) => population.seed),
      ...DEFAULT_SETTINGS,
      demandSamplingModel: demandSamplingModel === 'built-form-proxy' && demandWeights.usedBuiltFormProxy ? 'built-form-proxy' : 'uniform',
      demandFeaturesUsed: demandWeights.featureCount,
    },
    methodology: [
      demandSamplingModel === 'built-form-proxy'
        ? 'Origins are weighted by nearby OSM building and amenity feature density within 250 m; destinations receive stronger weights from nearby mapped amenities and a smaller building-context term. This local built-form/activity proxy is not population, employment, parcel use, trip survey demand, or a calibrated origin–destination matrix. A uniform fallback is used when the extract has no building/amenity features.'
        : 'Origin and destination nodes are sampled uniformly from the routable street graph. This is a baseline sampling design, not population-weighted or survey-derived demand.',
      'The study area is an OpenStreetMap extract. Origin and destination nodes are sampled from its routable street graph, not from the synthetic Meridian grid. Sampling is not weighted by population, jobs, housing, or observed trip demand.',
      'Each replicate creates a heterogeneous traveller population using deterministic seeded behavioural profiles. Replicate seeds are derived from the base seed and a fixed integer stride. Trips begin and end at sampled graph nodes and are routed over directed OSM street edges with Dijkstra shortest-path search.',
      'Walking routes exclude motorway classes and favour pedestrian streets where mapped. Motorized routes exclude pedestrian-only classes and preserve the direction of OSM one-way edges.',
      'A matched design reuses the same sampled origins, destinations, profiles and random choice values across every policy portfolio within a replicate. Reported policy deltas are paired against the no-new-policy baseline.',
      'Aggregate route overlap creates a simplified congestion penalty for car and motorized trips. The term counts how many sampled trip paths reuse each directed edge; it is not time-resolved vehicle occupancy and does not estimate calibrated traffic flow, capacity, queues or observed travel times.',
      'Mode speeds are assumptions: walking 4.5 km/h, transit 20 km/h and private vehicle 28 km/h at baseline. The transit mode reuses the motor-accessible street graph; it is not a GTFS-based transit network or timetable.',
      'Policy portfolios perturb the illustrative mode-choice utilities; they do not physically rebuild street geometry, change road capacity, relocate destinations, or simulate parcel-level land-use change. A mixed-use label therefore represents a mode-choice assumption, not a forecast of shorter real trips.',
      'Sensitivity checks vary policy responsiveness, congestion penalty and assumed car speed while keeping the sampled population and street network fixed.',
      'Every replicate-level metric summary reports the sample mean, sample standard deviation, min/max, count and a two-sided Student-t 95% interval for the mean. This interval is conditional on the chosen synthetic model and sampled replicates; it is not a confidence interval for real-city outcomes.',
      'Paired counterfactual intervals use the within-replicate scenario-minus-baseline differences, preserving the matched design. Their uncertainty is likewise within-model and not external or causal validation.',
    ],
    scenarios,
    counterfactuals,
    sensitivity,
  };
}

function formatMetric(value: number): string {
  return Number(value).toFixed(2);
}

export function formatUrbanReportMarkdown(report: NetworkExperimentReport): string {
  const lines: string[] = [
    '# NEXUS / Urban network experiment report',
    '',
    '- Generated: ' + report.generatedAt,
    '- Study area: ' + report.dataset.place,
    '- Dataset fingerprint: ' + report.dataset.fingerprint,
    '- OSM extract loaded: ' + report.dataset.loadedAt,
    '- Network: ' + report.dataset.counts.networkNodes + ' nodes · ' + report.dataset.counts.networkEdges + ' directed edges · ' + report.dataset.counts.roads + ' mapped road ways',
    '- Replicates: ' + report.settings.replicates + ' · agents per replicate: ' + report.settings.agentsPerReplicate + ' · base seed: ' + report.settings.baseSeed,
    '- Demand sampling: ' + report.settings.demandSamplingModel + ' · OSM building/amenity features available: ' + report.settings.demandFeaturesUsed,
    '- Replicate seeds: ' + report.settings.replicateSeeds.join(', '),
    '',
    '## Scenario comparison',
    '',
    '| Policy portfolio | Mean trip time (min) · SD · 95% CI | Walking (%) | Transit (%) | Car (%) | Unrouted (%) |',
    '|---|---:|---:|---:|---:|---:|',
  ];
  for (const scenario of report.scenarios) {
    const time = scenario.metrics.meanTravelTimeMin;
    const ci = time.confidenceInterval95;
    const interval = ci ? '[' + formatMetric(ci.lower) + ', ' + formatMetric(ci.upper) + ']' : 'n/a';
    lines.push('| ' + scenario.name + ' | ' + formatMetric(time.mean) + ' ± ' + formatMetric(time.standardDeviation) + ' · ' + interval +
      ' | ' + formatMetric(scenario.metrics.walkingSharePct.mean) + ' | ' + formatMetric(scenario.metrics.transitSharePct.mean) +
      ' | ' + formatMetric(scenario.metrics.carSharePct.mean) + ' | ' + formatMetric(scenario.metrics.unroutedSharePct.mean) + ' |');
  }
  lines.push('', '## Matched counterfactuals', '', 'Deltas are each portfolio minus the no-new-policy baseline. Negative travel-time and car-share deltas favour the intervention in this model.');
  lines.push('', '| Portfolio | Trip time Δ (min), 95% interval | Car share Δ (pp) | Walking share Δ (pp) |');
  lines.push('|---|---:|---:|---:|');
  for (const item of report.counterfactuals) {
    const time = item.deltas.meanTravelTimeMin;
    const car = item.deltas.carSharePct;
    const walk = item.deltas.walkingSharePct;
    const ci = time.confidenceInterval95;
    const interval = ci ? '[' + formatMetric(ci.lower) + ', ' + formatMetric(ci.upper) + ']' : 'n/a';
    lines.push('| ' + item.scenarioName + ' | ' + formatMetric(time.mean) + ' ' + interval + ' | ' +
      formatMetric(car.mean) + ' | ' + formatMetric(walk.mean) + ' |');
  }
  lines.push('', '## Sensitivity analysis', '', '| Parameter | Low | Nominal | High | Trip time at low / nominal / high (min) |');
  lines.push('|---|---:|---:|---:|---:|');
  for (const item of report.sensitivity) {
    lines.push('| ' + item.label + ' | ' + item.low.parameterValue + item.unit + ' | ' + item.nominal.parameterValue + item.unit + ' | ' +
      item.high.parameterValue + item.unit + ' | ' + formatMetric(item.low.meanTravelTimeMin.mean) + ' / ' +
      formatMetric(item.nominal.meanTravelTimeMin.mean) + ' / ' + formatMetric(item.high.meanTravelTimeMin.mean) + ' |');
  }
  lines.push('', '## Spatial differentiation', '', 'The experiment assigns trips to four origin quadrants (north-west, north-east, south-west, south-east). Per-scenario zone summaries are included in the JSON report.');
  lines.push('', '## Method and limitations', '');
  for (const note of report.methodology) lines.push('- ' + note);
  lines.push('', '## Reproducibility', '', 'Re-run with the same OSM extract (fingerprint above), demand sampling mode, replicate count, agent count and base seed. The network geometry and feature tags are part of the experiment input and should be archived with the accompanying GeoJSON export. All 95% intervals are conditional on the synthetic model and sampled replicates, not on real-world city outcomes.', '', report.dataset.attribution);
  return lines.join('\n');
}

export function formatUrbanReportCsv(report: NetworkExperimentReport): string {
  const rows = [
    ['scenario', 'replicates', 'demand_sampling_model', ...METRIC_KEYS.flatMap((key) => [
      key + '_mean', key + '_sd', key + '_ci95_lower', key + '_ci95_upper',
    ])].join(','),
  ];
  for (const scenario of report.scenarios) {
    const values: (string | number)[] = [scenario.name, report.settings.replicates, report.settings.demandSamplingModel];
    for (const key of METRIC_KEYS) {
      const summary = scenario.metrics[key];
      values.push(
        summary.mean,
        summary.standardDeviation,
        summary.confidenceInterval95?.lower ?? '',
        summary.confidenceInterval95?.upper ?? '',
      );
    }
    rows.push(values.map((value) => '"' + String(value).replace(/"/g, '""') + '"').join(','));
  }
  return rows.join('\n');
}
