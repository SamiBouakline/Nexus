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
  airQualityProxy: number;
  runoffPressure: number;
  baseline: {
    heatExposure: number;
    noiseExposure: number;
    walkability: number;
    canopyProxy: number;
    airQualityProxy: number;
    runoffPressure: number;
  };
  change: {
    heatExposure: number;
    noiseExposure: number;
    walkability: number;
    canopyProxy: number;
    airQualityProxy: number;
    runoffPressure: number;
    carActivity: number;
  };
}

const clamp = (value: number, min = 0, max = 100) => Math.min(max, Math.max(min, value));
const rounded = (value: number) => Number(value.toFixed(1));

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

/**
 * Combines OSM-derived baseline morphology with explicit, illustrative policy
 * response coefficients. Policy changes are scenario assumptions, not mapped
 * construction or observed environmental change.
 */
export function analyzeEnvironment(dataset: GeoDataset, state: Pick<CityState, 'interventions' | 'metrics'>): EnvironmentalIndicators {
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
  const green = has('green-network');
  const pedestrian = has('pedestrian-core');
  const transit = has('rapid-transit');
  const mixedUse = has('mixed-use');
  const pricing = has('congestion-pricing');

  // Reconstruct a no-new-policy reference from the live mobility state and
  // the same transparent response coefficients used below.
  const carActivityChange = (transit ? -8 : 0) + (pedestrian ? -3 : 0) + (mixedUse ? -3 : 0) + (pricing ? -10 : 0);
  const baselineCarActivity = clamp(state.metrics.carShare - carActivityChange);
  const currentCarActivity = clamp(state.metrics.carShare);

  const morphologyHeat = clamp(62 - greenCoverage * 0.78 + buildingCoverage * 0.2);
  const morphologyNoise = clamp(18 + roadDensity * 1.5 + dataset.stats.roads / areaKm2 * 0.018);
  const morphologyWalkability = clamp(24 + footwayShare * 0.36 + amenityDensity * 0.22);
  const morphologyCanopy = clamp(greenCoverage * 1.65);
  const morphologyAir = clamp(74 + (100 - baselineCarActivity) * 0.12);
  const morphologyRunoff = clamp(55 + buildingCoverage * 0.45 + roadDensity * 0.45 - greenCoverage * 0.4);

  const heatExposure = clamp(morphologyHeat - (green ? 8 : 0) - (pedestrian ? 1.5 : 0) - (mixedUse ? 1 : 0));
  const noiseExposure = clamp(morphologyNoise + currentCarActivity * 0.18 - (pedestrian ? 5 : 0) - (pricing ? 3 : 0) - (transit ? 2.5 : 0));
  const walkability = clamp(morphologyWalkability + (pedestrian ? 10 : 0) + (mixedUse ? 8 : 0) + (transit ? 2 : 0));
  const canopyProxy = clamp(morphologyCanopy + (green ? 12 : 0));
  const airQualityProxy = clamp(74 + (100 - currentCarActivity) * 0.12 + (green ? 3 : 0) + (transit ? 4 : 0) + (pricing ? 4 : 0) + (pedestrian ? 2 : 0));
  const runoffPressure = clamp(morphologyRunoff - (green ? 9 : 0) - (pedestrian ? 1 : 0));

  return {
    greenCoverage: rounded(greenCoverage),
    buildingCoverage: rounded(buildingCoverage),
    roadDensity: rounded(roadDensity),
    amenityDensity: rounded(amenityDensity),
    heatExposure: rounded(heatExposure),
    noiseExposure: rounded(noiseExposure),
    walkability: rounded(walkability),
    canopyProxy: rounded(canopyProxy),
    airQualityProxy: rounded(airQualityProxy),
    runoffPressure: rounded(runoffPressure),
    baseline: {
      heatExposure: rounded(morphologyHeat),
      noiseExposure: rounded(morphologyNoise + baselineCarActivity * 0.18),
      walkability: rounded(morphologyWalkability),
      canopyProxy: rounded(morphologyCanopy),
      airQualityProxy: rounded(morphologyAir),
      runoffPressure: rounded(morphologyRunoff),
    },
    change: {
      heatExposure: rounded(heatExposure - morphologyHeat),
      noiseExposure: rounded(noiseExposure - (morphologyNoise + baselineCarActivity * 0.18)),
      walkability: rounded(walkability - morphologyWalkability),
      canopyProxy: rounded(canopyProxy - morphologyCanopy),
      airQualityProxy: rounded(airQualityProxy - morphologyAir),
      runoffPressure: rounded(runoffPressure - morphologyRunoff),
      carActivity: rounded(currentCarActivity - baselineCarActivity),
    },
  };
}
