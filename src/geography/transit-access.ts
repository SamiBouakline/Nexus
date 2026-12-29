import type { GeoDataset, StreetNode } from './openstreetmap';
import { nearestStreetNode, shortestStreetRoute } from './openstreetmap';
import type { TransitFeed, TransitStop } from './gtfs';

export interface TransitWalkConnection {
  originStopId: string;
  originStopName: string;
  destinationStopId: string;
  destinationStopName: string;
  originWalkMeters: number;
  destinationWalkMeters: number;
  originWalkMinutes: number;
  destinationWalkMinutes: number;
  walkingSpeedKph: number;
  method: 'osm-directed-walking-network';
  caveat: string;
}

const MAX_STOP_SNAP_METERS = 300;
const MAX_ENDPOINT_CANDIDATE_METERS = 1_400;
const MAX_CANDIDATES_PER_ENDPOINT = 8;

function haversineMeters(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
  const radians = Math.PI / 180;
  const dLat = (b.lat - a.lat) * radians;
  const dLon = (b.lon - a.lon) * radians;
  const lat1 = a.lat * radians;
  const lat2 = b.lat * radians;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2;
  return 6_371_000 * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}

function pathLength(path: string[], edgeDistances: Map<string, Map<string, number>>): number {
  let total = 0;
  for (let index = 1; index < path.length; index += 1) {
    const distance = edgeDistances.get(path[index - 1])?.get(path[index]);
    if (distance === undefined) return Infinity;
    total += distance;
  }
  return total;
}

function bestWalkLeg(
  dataset: GeoDataset,
  endpoint: StreetNode,
  stops: TransitStop[],
  direction: 'access' | 'egress',
): { stop: TransitStop; distanceMeters: number } | null {
  const candidates = stops
    .map((stop) => ({ stop, airDistance: haversineMeters(endpoint, { lat: stop.lat, lon: stop.lon }) }))
    .filter((item) => item.airDistance <= MAX_ENDPOINT_CANDIDATE_METERS)
    .sort((a, b) => a.airDistance - b.airDistance)
    .slice(0, MAX_CANDIDATES_PER_ENDPOINT);

  const edgeDistances = new Map<string, Map<string, number>>();
  const addEdgeDistance = (from: string, to: string, distance: number) => {
    const neighbours = edgeDistances.get(from) ?? new Map<string, number>();
    neighbours.set(to, Math.min(neighbours.get(to) ?? Infinity, distance));
    edgeDistances.set(from, neighbours);
  };
  for (const edge of dataset.edges) {
    addEdgeDistance(edge.from, edge.to, edge.distanceM);
    if (edge.walkReverse !== false) addEdgeDistance(edge.to, edge.from, edge.distanceM);
  }
  let best: { stop: TransitStop; distanceMeters: number } | null = null;
  for (const candidate of candidates) {
    const snapped = nearestStreetNode(dataset, candidate.stop.lat, candidate.stop.lon);
    if (!snapped) continue;
    const snapDistance = haversineMeters(candidate.stop, snapped);
    if (snapDistance > MAX_STOP_SNAP_METERS) continue;
    const path = direction === 'access'
      ? shortestStreetRoute(dataset, endpoint.id, snapped.id, 'walk')
      : shortestStreetRoute(dataset, snapped.id, endpoint.id, 'walk');
    if (!path.length) continue;
    const networkDistance = pathLength(path, edgeDistances);
    if (!Number.isFinite(networkDistance)) continue;
    const distanceMeters = networkDistance + snapDistance;
    if (!best || distanceMeters < best.distanceMeters) best = { stop: candidate.stop, distanceMeters };
  }
  return best;
}

/**
 * Finds a GTFS stop pair by routing over the directed OSM pedestrian graph
 * from selected map endpoints. Stop/platform snaps remain straight-line
 * connector approximations; the route itself follows mapped walkable links.
 */
export function connectMapEndpointsToTransit(
  dataset: GeoDataset,
  feed: TransitFeed,
  originNodeId: string,
  destinationNodeId: string,
  walkingSpeedKph = 4.8,
): TransitWalkConnection | null {
  if (!Number.isFinite(walkingSpeedKph) || walkingSpeedKph < 2 || walkingSpeedKph > 8) {
    throw new Error('Walking speed must be between 2 and 8 km/h.');
  }
  const originNode = dataset.nodes.find((node) => node.id === originNodeId);
  const destinationNode = dataset.nodes.find((node) => node.id === destinationNodeId);
  if (!originNode || !destinationNode) throw new Error('Choose two endpoints on the active OSM walking network.');
  const access = bestWalkLeg(dataset, originNode, feed.stops, 'access');
  const egress = bestWalkLeg(dataset, destinationNode, feed.stops, 'egress');
  if (!access || !egress) {
    throw new Error('NEXUS could not connect both map endpoints to a GTFS stop through mapped pedestrian links within the 1.4 km search radius. Choose closer endpoints or a denser OSM extract.');
  }
  if (access.stop.id === egress.stop.id) {
    throw new Error('Both OSM endpoints resolved to the same GTFS stop. Move the destination farther away or choose stops manually.');
  }
  const metresPerMinute = walkingSpeedKph * 1_000 / 60;
  return {
    originStopId: access.stop.id,
    originStopName: access.stop.name,
    destinationStopId: egress.stop.id,
    destinationStopName: egress.stop.name,
    originWalkMeters: Number(access.distanceMeters.toFixed(1)),
    destinationWalkMeters: Number(egress.distanceMeters.toFixed(1)),
    originWalkMinutes: Number((access.distanceMeters / metresPerMinute).toFixed(1)),
    destinationWalkMinutes: Number((egress.distanceMeters / metresPerMinute).toFixed(1)),
    walkingSpeedKph,
    method: 'osm-directed-walking-network',
    caveat: 'Street portions follow the imported OSM pedestrian graph. The final GTFS platform-to-network connector is a straight-line snap capped at 300 m; platform entrances, crossings, barriers and station pathways may be missing.',
  };
}
