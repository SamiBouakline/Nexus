export type GeoKind = 'road' | 'building' | 'green' | 'amenity';

export interface GeoFeature {
  id: string;
  kind: GeoKind;
  name: string;
  tags: Record<string, string>;
  coordinates: [number, number][];
}

export interface StreetNode {
  id: string;
  lat: number;
  lon: number;
}

export interface StreetEdge {
  from: string;
  to: string;
  distanceM: number;
  highway: string;
  /** OSM-derived pedestrian-access screening; optional for legacy saved workspaces. */
  walkable?: boolean;
  /** Whether pedestrians may travel opposite the stored edge direction. */
  walkReverse?: boolean;
}

export interface GeoDataset {
  place: string;
  loadedAt: string;
  /** Overpass endpoint host that supplied this extract; absent on older saved workspaces. */
  source?: string;
  bounds: { west: number; south: number; east: number; north: number };
  center: { lat: number; lon: number };
  features: GeoFeature[];
  nodes: StreetNode[];
  edges: StreetEdge[];
  stats: { roads: number; buildings: number; greenSpaces: number; amenities: number; networkNodes: number; networkEdges: number };
}

interface OSMElement {
  type: 'way' | 'node' | 'relation';
  id: number;
  lat?: number;
  lon?: number;
  tags?: Record<string, string>;
  geometry?: { lat: number; lon: number }[];
}
interface OverpassResponse { elements: OSMElement[] }

const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v));
const pointId = (lat: number, lon: number) => lat.toFixed(6) + ':' + lon.toFixed(6);

/** Approximate representative location for a point, line or closed OSM polygon. */
export function representativePoint(feature: Pick<GeoFeature, 'coordinates'>): { lat: number; lon: number } | null {
  const coordinates = feature.coordinates;
  if (!coordinates.length) return null;

  if (coordinates.length >= 4) {
    const first = coordinates[0];
    const last = coordinates[coordinates.length - 1];
    const isClosedRing = Math.abs(first[0] - last[0]) < 1e-8 && Math.abs(first[1] - last[1]) < 1e-8;
    if (isClosedRing) {
      const originLon = first[0];
      const originLat = first[1];
      let twiceArea = 0;
      let centroidX = 0;
      let centroidY = 0;
      for (let index = 0; index < coordinates.length - 1; index += 1) {
        const x1 = coordinates[index][0] - originLon;
        const y1 = coordinates[index][1] - originLat;
        const x2 = coordinates[index + 1][0] - originLon;
        const y2 = coordinates[index + 1][1] - originLat;
        const cross = x1 * y2 - x2 * y1;
        twiceArea += cross;
        centroidX += (x1 + x2) * cross;
        centroidY += (y1 + y2) * cross;
      }
      if (Math.abs(twiceArea) > 1e-12) {
        const lon = originLon + centroidX / (3 * twiceArea);
        const lat = originLat + centroidY / (3 * twiceArea);
        if (Number.isFinite(lat) && Number.isFinite(lon)) return { lat, lon };
      }
    }
  }

  const points = coordinates.length > 1 &&
    Math.abs(coordinates[0][0] - coordinates[coordinates.length - 1][0]) < 1e-8 &&
    Math.abs(coordinates[0][1] - coordinates[coordinates.length - 1][1]) < 1e-8
    ? coordinates.slice(0, -1)
    : coordinates;
  const total = points.reduce((sum, point) => ({ lon: sum.lon + point[0], lat: sum.lat + point[1] }), { lon: 0, lat: 0 });
  return { lat: total.lat / points.length, lon: total.lon / points.length };
}

function distanceMeters(a: StreetNode, b: StreetNode): number {
  const radians = Math.PI / 180;
  const dLat = (b.lat - a.lat) * radians;
  const dLon = (b.lon - a.lon) * radians;
  const lat1 = a.lat * radians;
  const lat2 = b.lat * radians;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2;
  return 6371000 * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}

function isGreen(tags: Record<string, string>): boolean {
  return tags.leisure === 'park' || tags.leisure === 'garden' || tags.leisure === 'nature_reserve' ||
    tags.landuse === 'grass' || tags.landuse === 'forest' || tags.landuse === 'recreation_ground';
}

function kindFor(tags: Record<string, string>): GeoKind | null {
  if (tags.highway && tags.area !== 'yes' && tags.highway !== 'construction' && tags.highway !== 'proposed' && tags.highway !== 'bus_stop') return 'road';
  const mappedService = Boolean(
    tags.amenity || tags.shop || tags.tourism || tags.healthcare || tags.public_transport || tags.office || tags.craft ||
    tags.highway === 'bus_stop' || tags.railway === 'station' || tags.railway === 'halt' ||
    tags.railway === 'tram_stop' || tags.railway === 'subway_entrance' || tags.railway === 'platform' ||
    (tags.leisure && !isGreen(tags)),
  );
  if (mappedService) return 'amenity';
  if (tags.building && tags.building !== 'no') return 'building';
  if (isGreen(tags)) return 'green';
  return null;
}

function pedestrianAccess(tags: Record<string, string>, highway: string): { walkable: boolean; walkReverse: boolean } {
  const explicitFootAccess = tags.foot;
  const deniedByGeneralAccess = (tags.access === 'no' || tags.access === 'private') && !explicitFootAccess;
  const deniedByFootAccess = explicitFootAccess === 'no' || explicitFootAccess === 'private' || explicitFootAccess === 'use_sidepath';
  const restrictedHighway = highway === 'motorway' || highway === 'motorway_link' || highway === 'raceway';
  const walkable = !deniedByGeneralAccess && !deniedByFootAccess && (!restrictedHighway || explicitFootAccess === 'yes');
  const walkReverse = tags['oneway:foot'] !== 'yes' && tags['oneway:foot'] !== '1' && tags['foot:backward'] !== 'no';
  return { walkable, walkReverse };
}

const MAX_FEATURES = 12_000;
const MAX_NETWORK_NODES = 80_000;
const MAX_NETWORK_EDGES = 160_000;

export function normalizeOverpass(place: string, center: { lat: number; lon: number }, bounds: GeoDataset['bounds'], response: OverpassResponse, source?: string): GeoDataset {
  if (!response || !Array.isArray(response.elements)) {
    throw new Error('The map provider returned an invalid geographic extract.');
  }
  if (response.elements.length > 50_000) {
    throw new Error('This extract is too large to process. Search for a smaller neighbourhood.');
  }

  const nodes = new Map<string, StreetNode>();
  const edges: StreetEdge[] = [];
  const features: GeoFeature[] = [];
  const seen = new Set<string>();

  for (const element of response.elements) {
    if (!element || !Number.isFinite(element.id)) continue;
    const featureId = element.type + '/' + element.id;
    if (seen.has(featureId)) continue;
    seen.add(featureId);

    const tags = element.tags ?? {};
    const kind = kindFor(tags);
    if (!kind) continue;
    const raw = element.type === 'node' && Number.isFinite(element.lat) && Number.isFinite(element.lon)
      ? [{ lat: element.lat as number, lon: element.lon as number }]
      : element.geometry ?? [];
    const coordinates = raw
      .filter((point) => Number.isFinite(point.lat) && Number.isFinite(point.lon) &&
        Math.abs(point.lat) <= 90 && Math.abs(point.lon) <= 180)
      .map((point) => [point.lon, point.lat] as [number, number]);
    if (!coordinates.length) continue;

    features.push({
      id: featureId,
      kind,
      name: tags.name ?? tags['name:en'] ?? tags.amenity ?? tags.shop ?? tags.healthcare ?? tags.public_transport ?? tags.railway ?? tags.tourism ?? tags.leisure ?? tags.office ?? tags.craft ?? tags.highway ?? tags.building ?? 'Unnamed feature',
      tags,
      coordinates,
    });
    if (features.length > MAX_FEATURES) {
      throw new Error('This extract exceeds NEXUS feature limits. Search for a smaller neighbourhood.');
    }
    if (kind !== 'road' || coordinates.length < 2) continue;

    const roadNodes = coordinates.map(([lon, lat]) => {
      const id = pointId(lat, lon);
      if (!nodes.has(id)) nodes.set(id, { id, lat, lon });
      return nodes.get(id)!;
    });
    const oneway = tags.oneway === 'yes' || tags.oneway === '1' || tags.junction === 'roundabout';
    const reverseOnly = tags.oneway === '-1';
    const highway = tags.highway ?? 'road';
    const access = pedestrianAccess(tags, highway);
    for (let i = 0; i < roadNodes.length - 1; i += 1) {
      const from = roadNodes[i];
      const to = roadNodes[i + 1];
      const distanceM = distanceMeters(from, to);
      if (distanceM < 0.5) continue;
      if (!reverseOnly) edges.push({ from: from.id, to: to.id, distanceM, highway, ...access });
      if (!oneway || reverseOnly) edges.push({ from: to.id, to: from.id, distanceM, highway, ...access });
    }

    if (features.length > MAX_FEATURES || nodes.size > MAX_NETWORK_NODES || edges.length > MAX_NETWORK_EDGES) {
      throw new Error('This extract exceeds NEXUS processing limits. Search for a smaller neighbourhood.');
    }
  }

  if (!features.length) throw new Error('The selected map area contained no supported OpenStreetMap features.');
  const stats = {
    roads: features.filter((feature) => feature.kind === 'road').length,
    buildings: features.filter((feature) => feature.kind === 'building').length,
    greenSpaces: features.filter((feature) => feature.kind === 'green').length,
    amenities: features.filter((feature) => feature.kind === 'amenity').length,
    networkNodes: nodes.size,
    networkEdges: edges.length,
  };

  return {
    place, loadedAt: new Date().toISOString(), source, bounds, center,
    features, nodes: [...nodes.values()], edges, stats,
  };
}

interface PlaceSearchResult {
  lat: string;
  lon: string;
  display_name: string;
}

const datasetCache = new Map<string, GeoDataset>();

async function fetchJson<T>(url: string, timeoutMs: number): Promise<{ response: Response; data: T }> {
  const controller = new AbortController();
  const timer = globalThis.setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, {
      headers: { Accept: 'application/json' },
      signal: controller.signal,
      cache: 'force-cache',
    });
    let payload: T & { error?: string };
    try {
      payload = await response.json() as T & { error?: string };
    } catch {
      throw new Error('The map gateway returned an unreadable response (HTTP ' + response.status + ').');
    }
    if (!response.ok) {
      throw new Error(payload && typeof payload.error === 'string'
        ? payload.error
        : 'Map service returned HTTP ' + response.status + '.');
    }
    return { response, data: payload as T };
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') {
      throw new Error('The map request timed out. Try again or choose a smaller neighbourhood.');
    }
    throw error;
  } finally {
    globalThis.clearTimeout(timer);
  }
}

export type MapImportProgress = (stage: string) => void;

/**
 * Imports a compact, user-selected OSM extract through same-origin Vercel
 * endpoints. CDN/browser caching reduces repeat upstream requests, while the
 * server endpoint provides provider failover and service-specific headers.
 */
export async function fetchCityDataset(query: string, onProgress?: MapImportProgress): Promise<GeoDataset> {
  const trimmed = query.trim();
  if (trimmed.length < 2) throw new Error('Enter a city or neighbourhood name first.');
  if (trimmed.length > 120) throw new Error('Place names must be 120 characters or fewer.');

  const cacheKey = trimmed.toLocaleLowerCase();
  const cached = datasetCache.get(cacheKey);
  if (cached) {
    onProgress?.('Restoring the cached neighbourhood extract…');
    return cached;
  }

  onProgress?.('Resolving the place name…');
  const geocodeUrl = '/api/osm/geocode?q=' + encodeURIComponent(trimmed);
  const geocode = await fetchJson<PlaceSearchResult[]>(geocodeUrl, 15_000);
  if (!Array.isArray(geocode.data) || !geocode.data.length) {
    throw new Error('No matching place was found. Try a more specific city or neighbourhood.');
  }

  const match = geocode.data.find((place) =>
    Number.isFinite(Number(place.lat)) && Number.isFinite(Number(place.lon)) &&
    typeof place.display_name === 'string',
  );
  if (!match) throw new Error('Place search returned invalid coordinates.');

  const center = { lat: Number(match.lat), lon: Number(match.lon) };
  const half = 0.006;
  const bounds = {
    west: clamp(center.lon - half, -180, 180),
    south: clamp(center.lat - half, -85, 85),
    east: clamp(center.lon + half, -180, 180),
    north: clamp(center.lat + half, -85, 85),
  };

  const params = new URLSearchParams({
    west: bounds.west.toFixed(6),
    south: bounds.south.toFixed(6),
    east: bounds.east.toFixed(6),
    north: bounds.north.toFixed(6),
  });
  const extractUrl = '/api/osm/extract?' + params.toString();

  onProgress?.('Retrieving streets, buildings, green spaces and amenities…');
  let extract: { elements: OSMElement[]; source?: string } | null = null;
  let lastError: Error | null = null;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const result = await fetchJson<{ elements: OSMElement[]; source?: string }>(extractUrl, 52_000);
      extract = result.data;
      break;
    } catch (error) {
      lastError = error instanceof Error ? error : new Error('Unknown map data error.');
      if (attempt === 0) {
        onProgress?.('The first map request did not complete. Retrying through the data gateway…');
        await new Promise((resolve) => globalThis.setTimeout(resolve, 900));
      }
    }
  }
  if (!extract) throw new Error(lastError?.message ?? 'OpenStreetMap data could not be loaded. Please retry.');

  onProgress?.('Validating geometry and building the street network…');
  const dataset = normalizeOverpass(match.display_name, center, bounds, extract, extract.source);
  if (dataset.stats.roads === 0 || dataset.stats.networkNodes < 2 || dataset.stats.networkEdges === 0) {
    throw new Error('The map extract did not contain a usable street network. Try a nearby neighbourhood or a smaller place name.');
  }
  datasetCache.set(cacheKey, dataset);
  onProgress?.('Map import complete.');
  return dataset;
}

class MinHeap {
  private values: { id: string; score: number }[] = [];
  push(item: { id: string; score: number }) {
    this.values.push(item);
    let i = this.values.length - 1;
    while (i > 0) {
      const parent = Math.floor((i - 1) / 2);
      if (this.values[parent].score <= item.score) break;
      this.values[i] = this.values[parent];
      i = parent;
    }
    this.values[i] = item;
  }
  pop(): { id: string; score: number } | undefined {
    if (!this.values.length) return undefined;
    const first = this.values[0];
    const last = this.values.pop()!;
    if (this.values.length) {
      let i = 0;
      while (true) {
        const left = i * 2 + 1;
        const right = left + 1;
        if (left >= this.values.length) break;
        const child = right < this.values.length && this.values[right].score < this.values[left].score ? right : left;
        if (this.values[child].score >= last.score) break;
        this.values[i] = this.values[child];
        i = child;
      }
      this.values[i] = last;
    }
    return first;
  }
  get size() { return this.values.length; }
}

export type RouteMode = 'drive' | 'walk' | 'balanced';

function edgeCost(edge: StreetEdge, mode: RouteMode): number {
  const highway = edge.highway;
  if (mode === 'walk') {
    if (edge.walkable === false || highway === 'motorway' || highway === 'motorway_link' || highway === 'raceway') return Infinity;
    const preference = ['footway', 'pedestrian', 'path', 'steps', 'living_street', 'residential', 'service'];
    const index = preference.indexOf(highway);
    return edge.distanceM * (index >= 0 ? 0.72 + index * 0.035 : 1.2);
  }
  if (mode === 'drive') {
    if (['footway', 'pedestrian', 'path', 'steps', 'cycleway'].includes(highway)) return Infinity;
    const preference = ['motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'residential', 'service'];
    const index = preference.indexOf(highway);
    return edge.distanceM * (index >= 0 ? 0.78 + index * 0.06 : 1.35);
  }
  return edge.distanceM * (['footway', 'pedestrian', 'path', 'steps'].includes(highway) ? 1.2 : 1);
}

export function shortestStreetRoute(dataset: GeoDataset, startId: string, endId: string, mode: RouteMode = 'balanced'): string[] {
  if (startId === endId) return [startId];
  const known = new Set(dataset.nodes.map((node) => node.id));
  if (!known.has(startId) || !known.has(endId)) return [];
  const adjacency = new Map<string, StreetEdge[]>();
  const addArc = (from: string, to: string, edge: StreetEdge) => {
    const list = adjacency.get(from) ?? [];
    list.push({ ...edge, from, to });
    adjacency.set(from, list);
  };
  for (const edge of dataset.edges) {
    if (mode === 'walk') {
      if (edgeCost(edge, 'walk') === Infinity) continue;
      addArc(edge.from, edge.to, edge);
      if (edge.walkReverse !== false) addArc(edge.to, edge.from, edge);
    } else {
      addArc(edge.from, edge.to, edge);
    }
  }
  const distance = new Map<string, number>([[startId, 0]]);
  const previous = new Map<string, string>();
  const heap = new MinHeap();
  heap.push({ id: startId, score: 0 });
  while (heap.size) {
    const current = heap.pop()!;
    if (current.score !== distance.get(current.id)) continue;
    if (current.id === endId) break;
    for (const edge of adjacency.get(current.id) ?? []) {
      const cost = edgeCost(edge, mode);
      if (!Number.isFinite(cost)) continue;
      const candidate = current.score + cost;
      if (candidate < (distance.get(edge.to) ?? Infinity)) {
        distance.set(edge.to, candidate);
        previous.set(edge.to, current.id);
        heap.push({ id: edge.to, score: candidate });
      }
    }
  }
  if (!previous.has(endId)) return [];
  const path = [endId];
  let cursor = endId;
  while (cursor !== startId) {
    const parent = previous.get(cursor);
    if (!parent) return [];
    cursor = parent;
    path.push(cursor);
    if (path.length > dataset.nodes.length + 1) return [];
  }
  return path.reverse();
}

export function nearestStreetNode(dataset: GeoDataset, lat: number, lon: number): StreetNode | null {
  let best: StreetNode | null = null;
  let bestDistance = Infinity;
  for (const node of dataset.nodes) {
    const dLat = node.lat - lat;
    const dLon = (node.lon - lon) * Math.cos(lat * Math.PI / 180);
    const score = dLat * dLat + dLon * dLon;
    if (score < bestDistance) { bestDistance = score; best = node; }
  }
  return best;
}
