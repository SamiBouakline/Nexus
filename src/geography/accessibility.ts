import type { GeoDataset, GeoFeature, StreetNode } from './openstreetmap';

export type ServiceCategory = 'education' | 'healthcare' | 'groceries' | 'parks' | 'transit' | 'community';
export type CoverageThreshold = 5 | 10 | 15;

export const ACCESSIBILITY_CATEGORIES: {
  id: ServiceCategory;
  label: string;
  color: string;
  description: string;
}[] = [
  { id: 'education', label: 'Education', color: '#83b9e5', description: 'Schools, colleges, universities and libraries' },
  { id: 'healthcare', label: 'Healthcare', color: '#e58c83', description: 'Hospitals, clinics, doctors, dentists and pharmacies' },
  { id: 'groceries', label: 'Groceries', color: '#e6b56d', description: 'Supermarkets, grocery and convenience stores' },
  { id: 'parks', label: 'Parks', color: '#a8c879', description: 'Mapped public parks, gardens and playgrounds' },
  { id: 'transit', label: 'Transit', color: '#82c8b5', description: 'Mapped stops, stations, platforms and bus facilities' },
  { id: 'community', label: 'Community', color: '#e3a5c2', description: 'Community centres and civic/community services' },
];

export interface AccessibilitySample {
  id: string;
  lat: number;
  lon: number;
  nodeId: string | null;
  snapDistanceM: number | null;
  distancesM: Record<ServiceCategory, number | null>;
}

export interface AccessibilitySummary {
  category: ServiceCategory;
  facilityCount: number;
  networkMatchedFacilities: number;
  gridSamples: number;
  networkMatchedSamples: number;
  coverageWithin5MinPct: number | null;
  coverageWithin10MinPct: number | null;
  coverageWithin15MinPct: number | null;
  medianWalkMinutes: number | null;
}

export interface AccessibilityAnalysis {
  schemaVersion: 'nexus-accessibility/1.0';
  generatedAt: string;
  place: string;
  datasetImportedAt: string;
  attribution: string;
  walkingSpeedKph: number;
  sampleSpacingM: number;
  maxSnapDistanceM: number;
  legacyPedestrianAccessFallback: boolean;
  sampleMethod: string;
  networkMethod: string;
  samples: AccessibilitySample[];
  summaries: Record<ServiceCategory, AccessibilitySummary>;
}

export interface AccessibilityOptions {
  walkingSpeedKph?: number;
  sampleSpacingM?: number;
  maxSnapDistanceM?: number;
}

interface ProjectedNode {
  node: StreetNode;
  x: number;
  y: number;
}

interface SnappedPoint {
  node: StreetNode;
  distanceM: number;
}

interface FacilitySource {
  nodeId: string;
  accessDistanceM: number;
}

interface Neighbor {
  id: string;
  distanceM: number;
}

const CATEGORIES = ACCESSIBILITY_CATEGORIES.map((item) => item.id);
const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));

function hasAny(value: string | undefined, candidates: string[]): boolean {
  return Boolean(value && candidates.includes(value));
}

function isPubliclyAccessible(feature: GeoFeature): boolean {
  const access = feature.tags.access;
  const foot = feature.tags.foot;
  if (access === 'no' || access === 'private') return foot === 'yes' || foot === 'permissive';
  return foot !== 'no' && foot !== 'private';
}

/** Classifies only facilities that can be identified from the imported OSM tags. */
export function classifyServiceFeature(feature: Pick<GeoFeature, 'kind' | 'tags'>): ServiceCategory | null {
  const tags = feature.tags;
  const amenity = tags.amenity;
  const shop = tags.shop;
  const healthcare = tags.healthcare;
  const railway = tags.railway;
  const publicTransport = tags.public_transport;

  if (
    hasAny(amenity, ['hospital', 'clinic', 'doctors', 'dentist', 'pharmacy', 'nursing_home']) ||
    hasAny(healthcare, ['hospital', 'clinic', 'doctor', 'dentist', 'pharmacy', 'centre', 'physiotherapist', 'midwife']) ||
    hasAny(tags.social_facility, ['nursing_home', 'assisted_living', 'hospice']) ||
    healthcare === 'yes'
  ) return 'healthcare';

  if (
    hasAny(amenity, ['school', 'university', 'college', 'kindergarten', 'library', 'language_school', 'music_school']) ||
    hasAny(tags.office, ['educational_institution', 'university'])
  ) return 'education';

  if (
    hasAny(shop, ['supermarket', 'convenience', 'grocery', 'greengrocer', 'food', 'general', 'butcher', 'bakery', 'deli', 'farm', 'seafood', 'frozen_food', 'fruit', 'vegetables']) ||
    hasAny(amenity, ['marketplace', 'food_court'])
  ) return 'groceries';

  if (
    hasAny(publicTransport, ['platform', 'stop_position', 'station', 'stop_area']) ||
    hasAny(railway, ['station', 'halt', 'tram_stop', 'subway_entrance', 'platform']) ||
    tags.highway === 'bus_stop' ||
    amenity === 'bus_station'
  ) return 'transit';

  if (
    hasAny(tags.leisure, ['park', 'garden', 'playground', 'recreation_ground', 'nature_reserve']) ||
    hasAny(tags.landuse, ['recreation_ground']) ||
    (feature.kind === 'green' && hasAny(tags.leisure, ['park', 'garden', 'nature_reserve']))
  ) return 'parks';

  if (
    hasAny(amenity, ['community_centre', 'social_centre', 'social_facility', 'townhall', 'place_of_worship', 'post_office', 'arts_centre']) ||
    hasAny(tags.office, ['government', 'association'])
  ) return 'community';

  return null;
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

  get size(): number { return this.values.length; }
}

class NodeSpatialIndex {
  private readonly cells = new Map<string, ProjectedNode[]>();
  private readonly xScale: number;
  private readonly yScale = 110_574;

  constructor(
    nodes: StreetNode[],
    private readonly center: { lat: number; lon: number },
    private readonly cellSizeM: number,
  ) {
    this.xScale = 111_320 * Math.cos(center.lat * Math.PI / 180);
    for (const node of nodes) {
      const projected = this.project(node.lat, node.lon);
      const key = this.key(Math.floor(projected.x / cellSizeM), Math.floor(projected.y / cellSizeM));
      const bucket = this.cells.get(key) ?? [];
      bucket.push({ node, ...projected });
      this.cells.set(key, bucket);
    }
  }

  private project(lat: number, lon: number) {
    return {
      x: (lon - this.center.lon) * this.xScale,
      y: (lat - this.center.lat) * this.yScale,
    };
  }

  private key(x: number, y: number): string { return x + ':' + y; }

  nearest(lat: number, lon: number, maxDistanceM: number): SnappedPoint | null {
    const point = this.project(lat, lon);
    const baseX = Math.floor(point.x / this.cellSizeM);
    const baseY = Math.floor(point.y / this.cellSizeM);
    const radius = Math.ceil(maxDistanceM / this.cellSizeM) + 1;
    let best: SnappedPoint | null = null;
    let bestDistance = maxDistanceM;

    for (let dx = -radius; dx <= radius; dx += 1) {
      for (let dy = -radius; dy <= radius; dy += 1) {
        for (const candidate of this.cells.get(this.key(baseX + dx, baseY + dy)) ?? []) {
          const distanceM = Math.hypot(candidate.x - point.x, candidate.y - point.y);
          if (distanceM <= bestDistance) {
            bestDistance = distanceM;
            best = { node: candidate.node, distanceM };
          }
        }
      }
    }
    return best;
  }
}

function buildReverseWalkingGraph(dataset: GeoDataset): { adjacency: Map<string, Neighbor[]>; legacyFallback: boolean } {
  const adjacency = new Map<string, Neighbor[]>();
  const known = new Set(dataset.nodes.map((node) => node.id));
  let legacyFallback = false;
  const add = (from: string, to: string, distanceM: number) => {
    const list = adjacency.get(from) ?? [];
    list.push({ id: to, distanceM });
    adjacency.set(from, list);
  };

  for (const edge of dataset.edges) {
    if (!known.has(edge.from) || !known.has(edge.to) || !Number.isFinite(edge.distanceM) || edge.distanceM <= 0) continue;
    const isLegacy = edge.walkable === undefined;
    if (isLegacy) legacyFallback = true;
    const highwayBlocked = ['motorway', 'motorway_link', 'raceway'].includes(edge.highway);
    const walkable = edge.walkable ?? !highwayBlocked;
    if (!walkable) continue;

    // Build the reversed graph so a multi-source search from facilities yields
    // the shortest walking distance from every sampled origin to a facility.
    add(edge.to, edge.from, edge.distanceM);
    if (edge.walkReverse !== false) add(edge.from, edge.to, edge.distanceM);
  }
  return { adjacency, legacyFallback };
}

function shortestDistancesToFacilities(
  adjacency: Map<string, Neighbor[]>,
  sources: FacilitySource[],
): Map<string, number> {
  const distances = new Map<string, number>();
  const heap = new MinHeap();
  for (const source of sources) {
    if (source.accessDistanceM < (distances.get(source.nodeId) ?? Infinity)) {
      distances.set(source.nodeId, source.accessDistanceM);
      heap.push({ id: source.nodeId, score: source.accessDistanceM });
    }
  }

  while (heap.size) {
    const current = heap.pop()!;
    if (current.score !== distances.get(current.id)) continue;
    for (const neighbor of adjacency.get(current.id) ?? []) {
      const candidate = current.score + neighbor.distanceM;
      if (candidate < (distances.get(neighbor.id) ?? Infinity)) {
        distances.set(neighbor.id, candidate);
        heap.push({ id: neighbor.id, score: candidate });
      }
    }
  }
  return distances;
}

function featurePoint(feature: GeoFeature): { lat: number; lon: number } | null {
  if (!feature.coordinates.length) return null;
  let lon = 0;
  let lat = 0;
  for (const [pointLon, pointLat] of feature.coordinates) {
    lon += pointLon;
    lat += pointLat;
  }
  return { lat: lat / feature.coordinates.length, lon: lon / feature.coordinates.length };
}

function median(values: number[]): number | null {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

function makeGrid(dataset: GeoDataset, spacingM: number): { id: string; lat: number; lon: number }[] {
  const latitudeStep = spacingM / 110_574;
  const longitudeStep = spacingM / (111_320 * Math.max(0.2, Math.cos(dataset.center.lat * Math.PI / 180)));
  const samples: { id: string; lat: number; lon: number }[] = [];
  let index = 0;
  for (let lat = dataset.bounds.south + latitudeStep / 2; lat < dataset.bounds.north; lat += latitudeStep) {
    for (let lon = dataset.bounds.west + longitudeStep / 2; lon < dataset.bounds.east; lon += longitudeStep) {
      samples.push({ id: 'cell-' + index++, lat, lon });
    }
  }
  return samples;
}

/**
 * Measures access to mapped services along the imported pedestrian street graph.
 * It is an area-grid diagnostic, not a population-weighted accessibility estimate.
 */
export function analyzeAccessibility(dataset: GeoDataset, options: AccessibilityOptions = {}): AccessibilityAnalysis {
  if (!dataset.nodes.length || !dataset.edges.length) {
    throw new Error('Load an OpenStreetMap extract with a connected street network before running accessibility analysis.');
  }

  const walkingSpeedKph = clamp(options.walkingSpeedKph ?? 4.8, 2, 7);
  const sampleSpacingM = clamp(options.sampleSpacingM ?? 150, 75, 300);
  const maxSnapDistanceM = clamp(options.maxSnapDistanceM ?? 120, 40, 250);
  const index = new NodeSpatialIndex(dataset.nodes, dataset.center, 100);
  const { adjacency, legacyFallback } = buildReverseWalkingGraph(dataset);
  const facilities: Record<ServiceCategory, FacilitySource[]> = {
    education: [], healthcare: [], groceries: [], parks: [], transit: [], community: [],
  };
  const facilityCounts: Record<ServiceCategory, number> = {
    education: 0, healthcare: 0, groceries: 0, parks: 0, transit: 0, community: 0,
  };

  for (const feature of dataset.features) {
    if (!isPubliclyAccessible(feature)) continue;
    const category = classifyServiceFeature(feature);
    if (!category) continue;
    facilityCounts[category] += 1;
    const point = featurePoint(feature);
    if (!point) continue;
    const snapped = index.nearest(point.lat, point.lon, maxSnapDistanceM);
    if (!snapped) continue;
    facilities[category].push({ nodeId: snapped.node.id, accessDistanceM: snapped.distanceM });
  }

  const samples = makeGrid(dataset, sampleSpacingM).map((sample) => {
    const snapped = index.nearest(sample.lat, sample.lon, maxSnapDistanceM);
    const distancesM = {} as Record<ServiceCategory, number | null>;
    for (const category of CATEGORIES) {
      distancesM[category] = null;
    }
    return {
      ...sample,
      nodeId: snapped?.node.id ?? null,
      snapDistanceM: snapped?.distanceM ?? null,
      distancesM,
    };
  });

  const sampleByNode = new Map<string, number[]>();
  samples.forEach((sample, sampleIndex) => {
    if (!sample.nodeId) return;
    const matches = sampleByNode.get(sample.nodeId) ?? [];
    matches.push(sampleIndex);
    sampleByNode.set(sample.nodeId, matches);
  });

  const summaries = {} as Record<ServiceCategory, AccessibilitySummary>;
  for (const category of CATEGORIES) {
    const sources = facilities[category];
    const distances = shortestDistancesToFacilities(adjacency, sources);
    for (const [nodeId, sampleIndexes] of sampleByNode) {
      const networkDistance = distances.get(nodeId);
      if (networkDistance === undefined) continue;
      for (const sampleIndex of sampleIndexes) {
        const sample = samples[sampleIndex];
        sample.distancesM[category] = networkDistance + (sample.snapDistanceM ?? 0);
      }
    }

    const categoryDistances = samples
      .map((sample) => sample.distancesM[category])
      .filter((distance): distance is number => distance !== null);
    const minutes = categoryDistances.map((distance) => distance / 1000 / walkingSpeedKph * 60);
    const threshold = (limit: CoverageThreshold): number | null => {
      if (sources.length === 0) return null;
      const limitM = walkingSpeedKph * 1000 / 60 * limit;
      return Number((samples.filter((sample) => sample.distancesM[category] !== null && sample.distancesM[category]! <= limitM).length / Math.max(1, samples.length) * 100).toFixed(1));
    };

    summaries[category] = {
      category,
      facilityCount: facilityCounts[category],
      networkMatchedFacilities: sources.length,
      gridSamples: samples.length,
      networkMatchedSamples: samples.filter((sample) => sample.nodeId !== null).length,
      coverageWithin5MinPct: threshold(5),
      coverageWithin10MinPct: threshold(10),
      coverageWithin15MinPct: threshold(15),
      medianWalkMinutes: minutes.length ? Number((median(minutes) ?? 0).toFixed(1)) : null,
    };
  }

  return {
    schemaVersion: 'nexus-accessibility/1.0',
    generatedAt: new Date().toISOString(),
    place: dataset.place,
    datasetImportedAt: dataset.loadedAt,
    attribution: '© OpenStreetMap contributors (ODbL).',
    walkingSpeedKph,
    sampleSpacingM,
    maxSnapDistanceM,
    legacyPedestrianAccessFallback: legacyFallback,
    sampleMethod: 'Regular area grid at ' + sampleSpacingM + ' m spacing; each cell centre is snapped to the nearest mapped street node within ' + maxSnapDistanceM + ' m. Unmatched cells remain in the coverage denominator.',
    networkMethod: 'Multi-source Dijkstra on OSM street/footway geometry. Facility and sample snap offsets are added to network distance. Walking speed ' + walkingSpeedKph + ' km/h is an explicit travel-time assumption.',
    samples,
    summaries,
  };
}
