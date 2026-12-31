import type { GeoDataset, StreetNode } from './openstreetmap';
import type { TransitStop } from './gtfs';

export interface TransitStopWalkingAccess {
  stopId: string;
  nodeId: string | null;
  snapDistanceMeters: number | null;
  eligibleWalkNodes: number;
  status: 'connected' | 'outside-snap-limit' | 'no-pedestrian-network';
  interpretation: string;
}

function haversineMeters(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const radians = Math.PI / 180;
  const dLat = (lat2 - lat1) * radians;
  const dLon = (lon2 - lon1) * radians;
  const a = Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1 * radians) * Math.cos(lat2 * radians) * Math.sin(dLon / 2) ** 2;
  return 6_371_000 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function isPedestrianEdge(highway: string, walkable?: boolean): boolean {
  if (walkable === false) return false;
  return !['motorway', 'motorway_link', 'raceway'].includes(highway);
}

/**
 * Snaps GTFS platforms to the nearest node incident to an OSM pedestrian edge.
 * The connector is straight-line distance, not a verified platform pathway or
 * a mapped entrance route; the returned status makes that limitation explicit.
 */
export function estimateTransitStopWalkingAccess(
  dataset: GeoDataset | null,
  stop: TransitStop,
  maximumSnapMeters = 800,
): TransitStopWalkingAccess {
  if (!dataset) return {
    stopId: stop.id, nodeId: null, snapDistanceMeters: null, eligibleWalkNodes: 0,
    status: 'no-pedestrian-network', interpretation: 'Import an OSM street extract to assess pedestrian-network proximity.',
  };
  const eligibleIds = new Set<string>();
  for (const edge of dataset.edges) {
    if (!isPedestrianEdge(edge.highway, edge.walkable)) continue;
    eligibleIds.add(edge.from);
    eligibleIds.add(edge.to);
  }
  const nodes = new Map(dataset.nodes.map((node) => [node.id, node]));
  let nearest: StreetNode | null = null;
  let nearestDistance = Infinity;
  for (const id of eligibleIds) {
    const node = nodes.get(id);
    if (!node) continue;
    const distance = haversineMeters(stop.lat, stop.lon, node.lat, node.lon);
    if (distance < nearestDistance) { nearest = node; nearestDistance = distance; }
  }
  if (!nearest) return {
    stopId: stop.id, nodeId: null, snapDistanceMeters: null, eligibleWalkNodes: 0,
    status: 'no-pedestrian-network', interpretation: 'No eligible pedestrian edges were found in this OSM extract.',
  };
  if (nearestDistance > maximumSnapMeters) return {
    stopId: stop.id, nodeId: nearest.id, snapDistanceMeters: Number(nearestDistance.toFixed(1)),
    eligibleWalkNodes: eligibleIds.size, status: 'outside-snap-limit',
    interpretation: 'Nearest pedestrian edge is beyond the configured snap limit; no access connector is assumed.',
  };
  return {
    stopId: stop.id, nodeId: nearest.id, snapDistanceMeters: Number(nearestDistance.toFixed(1)),
    eligibleWalkNodes: eligibleIds.size, status: 'connected',
    interpretation: 'Straight-line platform-to-nearest-walkable-node connector. OSM graph completeness, station pathways, entrances, crossings and barriers are not verified.',
  };
}
