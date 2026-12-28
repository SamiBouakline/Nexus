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
}

export interface GeoDataset {
  place: string;
  loadedAt: string;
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
interface GeocodeResult { lat: string; lon: string; display_name: string }

const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v));
const pointId = (lat: number, lon: number) => lat.toFixed(6) + ':' + lon.toFixed(6);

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
  if (tags.highway && tags.area !== 'yes' && tags.highway !== 'construction' && tags.highway !== 'proposed') return 'road';
  if (tags.building && tags.building !== 'no') return 'building';
  if (isGreen(tags)) return 'green';
  if (tags.amenity || tags.shop || tags.tourism) return 'amenity';
  return null;
}

export function normalizeOverpass(place: string, center: { lat: number; lon: number }, bounds: GeoDataset['bounds'], response: OverpassResponse): GeoDataset {
  const nodes = new Map<string, StreetNode>();
  const edges: StreetEdge[] = [];
  const features: GeoFeature[] = [];
  for (const element of response.elements ?? []) {
    const tags = element.tags ?? {};
    const kind = kindFor(tags);
    if (!kind) continue;
    const raw = element.type === 'node' && Number.isFinite(element.lat) && Number.isFinite(element.lon)
      ? [{ lat: element.lat as number, lon: element.lon as number }]
      : element.geometry ?? [];
    const coordinates = raw.filter((p) => Number.isFinite(p.lat) && Number.isFinite(p.lon))
      .map((p) => [p.lon, p.lat] as [number, number]);
    if (!coordinates.length) continue;
    features.push({
      id: element.type + '/' + element.id,
      kind,
      name: tags.name ?? tags['name:en'] ?? tags.amenity ?? tags.highway ?? tags.building ?? 'Unnamed feature',
      tags,
      coordinates,
    });
    if (kind !== 'road' || coordinates.length < 2) continue;
    const roadNodes = coordinates.map(([lon, lat]) => {
      const id = pointId(lat, lon);
      if (!nodes.has(id)) nodes.set(id, { id, lat, lon });
      return nodes.get(id)!;
    });
    const oneway = tags.oneway === 'yes' || tags.oneway === '1' || tags.junction === 'roundabout';
    const reverseOnly = tags.oneway === '-1';
    for (let i = 0; i < roadNodes.length - 1; i += 1) {
      const a = roadNodes[i];
      const b = roadNodes[i + 1];
      const distanceM = distanceMeters(a, b);
      if (distanceM < 0.5) continue;
      if (!reverseOnly) edges.push({ from: a.id, to: b.id, distanceM, highway: tags.highway ?? 'road' });
      if (!oneway || reverseOnly) edges.push({ from: b.id, to: a.id, distanceM, highway: tags.highway ?? 'road' });
    }
  }
  const stats = {
    roads: features.filter((f) => f.kind === 'road').length,
    buildings: features.filter((f) => f.kind === 'building').length,
    greenSpaces: features.filter((f) => f.kind === 'green').length,
    amenities: features.filter((f) => f.kind === 'amenity').length,
    networkNodes: nodes.size,
    networkEdges: edges.length,
  };
  return { place, loadedAt: new Date().toISOString(), bounds, center, features: features.slice(0, 6000), nodes: [...nodes.values()], edges, stats };
}

export async function fetchCityDataset(query: string): Promise<GeoDataset> {
  const trimmed = query.trim();
  if (trimmed.length < 2) throw new Error('Enter a city or neighbourhood name first.');
  const geocodeUrl = 'https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&q=' + encodeURIComponent(trimmed);
  const geocodeResponse = await fetch(geocodeUrl, { headers: { 'Accept-Language': 'en' } });
  if (!geocodeResponse.ok) throw new Error('The OpenStreetMap place search is unavailable (' + geocodeResponse.status + ').');
  const matches = await geocodeResponse.json() as GeocodeResult[];
  if (!matches.length) throw new Error('No matching place was found. Try a more specific city or neighbourhood.');
  const center = { lat: Number(matches[0].lat), lon: Number(matches[0].lon) };
  if (!Number.isFinite(center.lat) || !Number.isFinite(center.lon)) throw new Error('The place search returned invalid coordinates.');
  const half = 0.006;
  const bounds = {
    west: clamp(center.lon - half, -180, 180),
    south: clamp(center.lat - half, -85, 85),
    east: clamp(center.lon + half, -180, 180),
    north: clamp(center.lat + half, -85, 85),
  };
  const bbox = bounds.south + ',' + bounds.west + ',' + bounds.north + ',' + bounds.east;
  const queryText = '[out:json][timeout:35];(way["highway"]["area"!="yes"](' + bbox + ');way["building"](' + bbox + ');way["leisure"~"park|garden|nature_reserve"](' + bbox + ');way["landuse"~"grass|forest|recreation_ground"](' + bbox + ');node["amenity"](' + bbox + '););out geom;';
  const endpoints = ['https://overpass-api.de/api/interpreter', 'https://overpass.kumi.systems/api/interpreter'];
  let lastError: Error | null = null;
  for (const endpoint of endpoints) {
    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8' },
        body: 'data=' + encodeURIComponent(queryText),
      });
      if (!response.ok) throw new Error('Map data service returned ' + response.status + '.');
      const data = await response.json() as OverpassResponse;
      const dataset = normalizeOverpass(matches[0].display_name, center, bounds, data);
      if (!dataset.stats.roads || !dataset.nodes.length) throw new Error('No routable streets were found in this map window.');
      return dataset;
    } catch (error) {
      lastError = error instanceof Error ? error : new Error('Unknown map data error.');
    }
  }
  throw new Error(lastError?.message ?? 'OpenStreetMap data could not be loaded. Please retry.');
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
    if (highway === 'motorway' || highway === 'motorway_link') return Infinity;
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
  for (const edge of dataset.edges) {
    const list = adjacency.get(edge.from) ?? [];
    list.push(edge);
    adjacency.set(edge.from, list);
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
