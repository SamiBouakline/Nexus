import type { CityState } from '../simulation/types';
import type { GeoDataset, GeoFeature } from './openstreetmap';

export type SpatialLayerId = 'heat' | 'noise' | 'walkability' | 'canopy' | 'air' | 'runoff';
export type SpatialEnvironmentView = 'baseline' | 'scenario';

export interface SpatialLayerReading {
  baseline: Record<SpatialLayerId, number>;
  scenario: Record<SpatialLayerId, number>;
  interventionStrength: number;
}

const clamp = (value: number, min = 0, max = 100) => Math.min(max, Math.max(min, value));
const round = (value: number) => Number(value.toFixed(1));

function centroid(feature: GeoFeature): { lat: number; lon: number } | null {
  if (!feature.coordinates.length) return null;
  const sum = feature.coordinates.reduce(
    (acc, [lon, lat]) => ({ lat: acc.lat + lat, lon: acc.lon + lon }),
    { lat: 0, lon: 0 },
  );
  return { lat: sum.lat / feature.coordinates.length, lon: sum.lon / feature.coordinates.length };
}

function distanceMeters(a: { lat: number; lon: number }, b: { lat: number; lon: number }) {
  const meanLat = (a.lat + b.lat) / 2;
  const dx = (a.lon - b.lon) * 111_320 * Math.cos(meanLat * Math.PI / 180);
  const dy = (a.lat - b.lat) * 110_570;
  return Math.hypot(dx, dy);
}

function proximity(point: { lat: number; lon: number }, candidates: { lat: number; lon: number }[], radius: number) {
  let nearest = Infinity;
  for (const candidate of candidates) {
    const distance = distanceMeters(point, candidate);
    if (distance < nearest) nearest = distance;
    if (nearest <= 8) return 1;
  }
  return Number.isFinite(nearest) ? clamp(1 - nearest / radius, 0, 1) : 0;
}

const hierarchyScore: Record<string, number> = {
  motorway: 1, motorway_link: 0.92, trunk: 0.88, trunk_link: 0.8,
  primary: 0.76, primary_link: 0.7, secondary: 0.62, secondary_link: 0.56,
  tertiary: 0.46, tertiary_link: 0.4, unclassified: 0.34,
  residential: 0.27, living_street: 0.14, service: 0.2,
  cycleway: 0.1, footway: 0.08, pedestrian: 0.07, path: 0.08, steps: 0.1,
};

const zeroValues = (): Record<SpatialLayerId, number> => ({
  heat: 0, noise: 0, walkability: 0, canopy: 0, air: 0, runoff: 0,
});

function roundValues(values: Record<SpatialLayerId, number>) {
  return Object.fromEntries(
    Object.entries(values).map(([key, value]) => [key, round(clamp(value))]),
  ) as Record<SpatialLayerId, number>;
}

/**
 * Allocates comparative scenario indices to actual OSM street-way geometry.
 *
 * Spatial influences are distance-weighted from mapped green polygons,
 * buildings and amenity points. Policy coefficients are deliberately
 * illustrative: they do not represent measured environmental conditions,
 * planted trees, built projects, transit routes, or calibrated dispersion.
 */
export function buildSpatialEnvironment(
  dataset: GeoDataset,
  state: Pick<CityState, 'interventions' | 'metrics'>,
): Map<string, SpatialLayerReading> {
  const greens = dataset.features
    .filter((feature) => feature.kind === 'green')
    .map(centroid)
    .filter((point): point is NonNullable<typeof point> => point !== null);
  const buildings = dataset.features
    .filter((feature) => feature.kind === 'building')
    .map(centroid)
    .filter((point): point is NonNullable<typeof point> => point !== null);
  const amenities = dataset.features
    .filter((feature) => feature.kind === 'amenity')
    .map(centroid)
    .filter((point): point is NonNullable<typeof point> => point !== null);

  const has = (id: string) => state.interventions.some((item) => item.id === id);
  const greenNetwork = has('green-network');
  const pedestrianCore = has('pedestrian-core');
  const transitPriority = has('rapid-transit');
  const mixedUse = has('mixed-use');
  const congestionPricing = has('congestion-pricing');
  const results = new Map<string, SpatialLayerReading>();

  for (const road of dataset.features) {
    if (road.kind !== 'road' || road.coordinates.length < 2) continue;
    const [lon, lat] = road.coordinates[Math.floor((road.coordinates.length - 1) / 2)];
    const point = { lat, lon };
    const hierarchy = hierarchyScore[road.tags.highway ?? ''] ?? 0.32;
    const greenInfluence = proximity(point, greens, 300);
    const buildingInfluence = proximity(point, buildings, 150);
    const amenityInfluence = proximity(point, amenities, 240);
    const localStreet = clamp((0.62 - hierarchy) / 0.62, 0, 1);
    const greenTarget = clamp(Math.max(greenInfluence, amenityInfluence * 0.38) * (0.55 + localStreet * 0.45));
    const pedestrianTarget = localStreet * (0.35 + amenityInfluence * 0.65);
    const transitTarget = clamp(hierarchy * 0.72 + amenityInfluence * 0.18);
    const pricingTarget = hierarchy;

    const baseline = zeroValues();
    baseline.heat = 46 + hierarchy * 18 + buildingInfluence * 12 - greenInfluence * 15;
    baseline.noise = 20 + hierarchy * 62 + buildingInfluence * 8;
    baseline.walkability = 18 + amenityInfluence * 38 + (1 - hierarchy) * 28 +
      (['footway', 'pedestrian', 'cycleway', 'path'].includes(road.tags.highway ?? '') ? 12 : 0);
    baseline.canopy = 15 + greenInfluence * 75;
    baseline.air = 80 - hierarchy * 26 - buildingInfluence * 8;
    baseline.runoff = 26 + hierarchy * 14 + buildingInfluence * 35 - greenInfluence * 26;

    const scenario = { ...baseline };
    let interventionStrength = 0;

    if (greenNetwork) {
      scenario.heat -= 7 * greenTarget;
      scenario.canopy += 12 * greenTarget;
      scenario.runoff -= 9 * greenTarget;
      interventionStrength = Math.max(interventionStrength, greenTarget);
    }
    if (pedestrianCore) {
      scenario.heat -= 1.5 * pedestrianTarget;
      scenario.noise -= 6 * pedestrianTarget;
      scenario.walkability += 12 * pedestrianTarget;
      scenario.air += 2 * pedestrianTarget;
      scenario.runoff -= pedestrianTarget;
      interventionStrength = Math.max(interventionStrength, pedestrianTarget);
    }
    if (transitPriority) {
      scenario.noise -= 3 * transitTarget;
      scenario.air += 4 * transitTarget;
      interventionStrength = Math.max(interventionStrength, transitTarget);
    }
    if (mixedUse) {
      scenario.heat -= 1.2 * amenityInfluence;
      scenario.walkability += 7 * amenityInfluence;
      scenario.air += 1.2 * amenityInfluence;
      interventionStrength = Math.max(interventionStrength, amenityInfluence);
    }
    if (congestionPricing) {
      scenario.noise -= 4 * pricingTarget;
      scenario.air += 5 * pricingTarget;
      interventionStrength = Math.max(interventionStrength, pricingTarget);
    }

    results.set(road.id, {
      baseline: roundValues(baseline),
      scenario: roundValues(scenario),
      interventionStrength: round(interventionStrength),
    });
  }

  return results;
}
