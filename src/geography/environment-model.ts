import type { CityState } from '../simulation/types';
import type { GeoDataset } from './openstreetmap';

export interface EnvironmentalIndicators {
  greenCoverage: number;
  buildingCoverage: number;
  roadDensity: number;
  amenityDensity: number;
  heatExposure: number;
  noiseExposure: number;
  walkability: number;
  canopyProxy: number;
}

const clamp = (value: number, min = 0, max = 100) => Math.min(max, Math.max(min, value));
function polygonAreaKm2(points: [number, number][], latitude: number): number {
  if (points.length < 3) return 0;
  const xScale = 111.32 * Math.cos(latitude * Math.PI / 180);
  const yScale = 110.57;
  let area = 0;
  for (let i = 0; i < points.length; i += 1) {
    const a = points[i];
    const b = points[(i + 1) % points.length];
    area += a[0] * xScale * b[1] * yScale - b[0] * xScale * a[1] * yScale;
  }
  return Math.abs(area / 2);
}

export function analyzeEnvironment(dataset: GeoDataset, state: Pick<CityState, 'interventions'>): EnvironmentalIndicators {
  const widthKm = (dataset.bounds.east - dataset.bounds.west) * 111.32 * Math.cos(dataset.center.lat * Math.PI / 180);
  const heightKm = (dataset.bounds.north - dataset.bounds.south) * 110.57;
  const areaKm2 = Math.max(0.05, widthKm * heightKm);
  const greenArea = dataset.features.filter((f) => f.kind === 'green').reduce((sum, feature) => sum + polygonAreaKm2(feature.coordinates, dataset.center.lat), 0);
  const buildingArea = dataset.features.filter((f) => f.kind === 'building').reduce((sum, feature) => sum + polygonAreaKm2(feature.coordinates, dataset.center.lat), 0);
  const undirectedSegments = new Map<string, number>();
  for (const edge of dataset.edges) undirectedSegments.set([edge.from, edge.to].sort().join('|'), edge.distanceM);
  const networkKm = [...undirectedSegments.values()].reduce((sum, distance) => sum + distance, 0) / 1000;
  const greenCoverage = clamp(greenArea / areaKm2 * 100);
  const buildingCoverage = clamp(buildingArea / areaKm2 * 100);
  const roadDensity = clamp(networkKm / areaKm2, 0, 60);
  const amenityDensity = clamp(dataset.stats.amenities / areaKm2, 0, 250);
  const footwayCount = dataset.features.filter((f) => ['footway', 'pedestrian', 'path', 'cycleway'].includes(f.tags.highway ?? '')).length;
  const roadCount = Math.max(1, dataset.stats.roads);
  const footwayShare = footwayCount / roadCount * 100;
  const has = (id: string) => state.interventions.some((item) => item.id === id);
  const canopyProxy = clamp(greenCoverage * 1.65 + (has('green-network') ? 12 : 0));
  return {
    greenCoverage: Number(greenCoverage.toFixed(1)),
    buildingCoverage: Number(buildingCoverage.toFixed(1)),
    roadDensity: Number(roadDensity.toFixed(1)),
    amenityDensity: Number(amenityDensity.toFixed(1)),
    heatExposure: Number(clamp(62 - greenCoverage * 0.78 + buildingCoverage * 0.2 - (has('green-network') ? 9 : 0)).toFixed(1)),
    noiseExposure: Number(clamp(18 + roadDensity * 1.5 + dataset.stats.roads / areaKm2 * 0.018 - (has('pedestrian-core') ? 7 : 0)).toFixed(1)),
    walkability: Number(clamp(24 + footwayShare * 0.36 + amenityDensity * 0.22 + (has('mixed-use') ? 8 : 0) + (has('pedestrian-core') ? 10 : 0)).toFixed(1)),
    canopyProxy: Number(canopyProxy.toFixed(1)),
  };
}
