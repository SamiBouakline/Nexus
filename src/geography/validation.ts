import { representativePoint } from './openstreetmap';
import { classifyServiceFeature } from './accessibility';
import type { GeoDataset, GeoFeature } from './openstreetmap';
import type { AccessibilityAnalysis, ServiceCategory } from './accessibility';

export type ValidationCategory = ServiceCategory;

export interface FacilityReferenceRecord {
  id: string;
  name: string;
  category: ValidationCategory;
  lat: number;
  lon: number;
  /** WGS84 polygon parts, each containing an outer ring and optional interior rings. */
  polygons?: Array<Array<Array<[number, number]>>>;
}

export interface AccessObservationRecord {
  id: string;
  name: string;
  category: ValidationCategory;
  lat: number;
  lon: number;
  observedMinutes: number;
}

export interface CsvParseResult<T> {
  records: T[];
  warnings: string[];
}

export interface FacilityCategoryResult {
  category: ValidationCategory;
  referenceCount: number;
  osmCount: number;
  matched: number;
  falsePositives: number;
  falseNegatives: number;
  precision: number | null;
  recall: number | null;
  f1: number | null;
}

export interface FacilityValidationResult {
  generatedAt: string;
  toleranceM: number;
  inputCount: number;
  referenceWithinArea: number;
  referenceOutsideArea: number;
  osmFacilityCount: number;
  matched: number;
  falsePositives: number;
  falseNegatives: number;
  precision: number | null;
  recall: number | null;
  f1: number | null;
  medianMatchDistanceM: number | null;
  percentile95MatchDistanceM: number | null;
  categories: FacilityCategoryResult[];
  matches: { referenceId: string; osmId: string; category: ValidationCategory; distanceM: number }[];
}

export interface AccessValidationResult {
  generatedAt: string;
  matchToleranceM: number;
  walkingSpeedKph: number;
  inputCount: number;
  observationsWithinArea: number;
  observationsOutsideArea: number;
  matched: number;
  tooFarFromGrid: number;
  noModelRoute: number;
  maeMinutes: number | null;
  rmseMinutes: number | null;
  meanBiasMinutes: number | null;
  medianAbsoluteErrorMinutes: number | null;
  pearsonCorrelation: number | null;
  pairs: {
    observationId: string;
    category: ValidationCategory;
    observedMinutes: number;
    modelMinutes: number;
    errorMinutes: number;
    gridOffsetM: number;
  }[];
}

const CATEGORY_IDS: ValidationCategory[] = ['education', 'healthcare', 'groceries', 'parks', 'transit', 'community'];
const CATEGORY_SET = new Set<string>(CATEGORY_IDS);
const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));

function csvRows(input: string): string[][] {
  const text = input.replace(/^\uFEFF/, '');
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i += 1) {
    const char = text[i];
    if (quoted) {
      if (char === '"' && text[i + 1] === '"') { cell += '"'; i += 1; }
      else if (char === '"') quoted = false;
      else cell += char;
    } else if (char === '"' && cell.length === 0) quoted = true;
    else if (char === ',') { row.push(cell); cell = ''; }
    else if (char === '\n' || char === '\r') {
      if (char === '\r' && text[i + 1] === '\n') i += 1;
      row.push(cell); cell = '';
      if (row.some((value) => value.trim() !== '')) rows.push(row);
      row = [];
    } else cell += char;
  }
  if (quoted) throw new Error('The CSV contains an unclosed quoted field.');
  row.push(cell);
  if (row.some((value) => value.trim() !== '')) rows.push(row);
  return rows;
}

function normalizeHeader(value: string): string {
  return value.trim().toLowerCase().replace(/[\s-]+/g, '_');
}

function headerIndex(headers: string[], aliases: string[], requiredLabel: string): number {
  const index = headers.findIndex((header) => aliases.includes(header));
  if (index < 0) throw new Error('Missing required CSV column: ' + requiredLabel + '.');
  return index;
}

function coordinate(row: string[], index: number, field: string, rowNumber: number): number {
  const raw = row[index]?.trim() ?? '';
  if (!raw) throw new Error('Row ' + rowNumber + ': ' + field + ' must be a number.');
  const value = Number(raw);
  if (!Number.isFinite(value)) throw new Error('Row ' + rowNumber + ': ' + field + ' must be a number.');
  const limit = field === 'latitude' ? 90 : 180;
  if (value < -limit || value > limit) throw new Error('Row ' + rowNumber + ': ' + field + ' is outside its valid range.');
  return value;
}

function categoryValue(value: string | undefined, rowNumber: number): ValidationCategory {
  const category = (value ?? '').trim().toLowerCase().replace(/[\s-]+/g, '_');
  if (!CATEGORY_SET.has(category)) {
    throw new Error('Row ' + rowNumber + ': category must be one of ' + CATEGORY_IDS.join(', ') + '.');
  }
  return category as ValidationCategory;
}

function parseWith<T>(input: string, build: (row: string[], headers: string[], rowNumber: number) => T): CsvParseResult<T> {
  const rows = csvRows(input);
  if (rows.length < 2) throw new Error('The CSV needs a header row and at least one data row.');
  const headers = rows[0].map(normalizeHeader);
  if (headers.some((header) => !header)) throw new Error('The CSV contains an empty column heading.');
  if (rows.length - 1 > 5000) throw new Error('The validation import is limited to 5,000 records per file.');
  const records: T[] = [];
  const warnings: string[] = [];
  rows.slice(1).forEach((row, index) => {
    try { records.push(build(row, headers, index + 2)); }
    catch (error) {
      const message = error instanceof Error ? error.message : 'Invalid row.';
      throw new Error(message);
    }
  });
  return { records, warnings };
}

export function parseFacilityReferenceCsv(input: string): CsvParseResult<FacilityReferenceRecord> {
  return parseWith(input, (row, headers, rowNumber) => {
    const latIndex = headerIndex(headers, ['latitude', 'lat'], 'latitude');
    const lonIndex = headerIndex(headers, ['longitude', 'lon', 'lng', 'long'], 'longitude');
    const categoryIndex = headerIndex(headers, ['category', 'service_category'], 'category');
    const idIndex = headers.findIndex((header) => header === 'id' || header === 'osm_id' || header === 'facility_id');
    const nameIndex = headers.findIndex((header) => header === 'name' || header === 'facility_name');
    return {
      id: idIndex >= 0 && row[idIndex]?.trim() ? row[idIndex].trim() : 'reference-' + (rowNumber - 1),
      name: nameIndex >= 0 ? (row[nameIndex] ?? '').trim() : '',
      category: categoryValue(row[categoryIndex], rowNumber),
      lat: coordinate(row, latIndex, 'latitude', rowNumber),
      lon: coordinate(row, lonIndex, 'longitude', rowNumber),
    };
  });
}

export function parseAccessObservationCsv(input: string): CsvParseResult<AccessObservationRecord> {
  return parseWith(input, (row, headers, rowNumber) => {
    const latIndex = headerIndex(headers, ['latitude', 'lat'], 'latitude');
    const lonIndex = headerIndex(headers, ['longitude', 'lon', 'lng', 'long'], 'longitude');
    const categoryIndex = headerIndex(headers, ['category', 'service_category'], 'category');
    const minutesIndex = headerIndex(headers, ['observed_minutes', 'walking_minutes', 'travel_time_min'], 'observed_minutes');
    const idIndex = headers.findIndex((header) => header === 'id' || header === 'observation_id');
    const nameIndex = headers.findIndex((header) => header === 'name' || header === 'site_name');
    const rawMinutes = row[minutesIndex]?.trim() ?? '';
    const observedMinutes = Number(rawMinutes);
    if (!rawMinutes || !Number.isFinite(observedMinutes) || observedMinutes < 0 || observedMinutes > 240) {
      throw new Error('Row ' + rowNumber + ': observed_minutes must be between 0 and 240.');
    }
    return {
      id: idIndex >= 0 && row[idIndex]?.trim() ? row[idIndex].trim() : 'observation-' + (rowNumber - 1),
      name: nameIndex >= 0 ? (row[nameIndex] ?? '').trim() : '',
      category: categoryValue(row[categoryIndex], rowNumber),
      lat: coordinate(row, latIndex, 'latitude', rowNumber),
      lon: coordinate(row, lonIndex, 'longitude', rowNumber),
      observedMinutes,
    };
  });
}

function insideBounds(dataset: GeoDataset, point: { lat: number; lon: number }): boolean {
  return point.lat >= dataset.bounds.south && point.lat <= dataset.bounds.north &&
    point.lon >= dataset.bounds.west && point.lon <= dataset.bounds.east;
}

function haversineMeters(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
  const radians = Math.PI / 180;
  const dLat = (b.lat - a.lat) * radians;
  const dLon = (b.lon - a.lon) * radians;
  const lat1 = a.lat * radians;
  const lat2 = b.lat * radians;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2;
  return 6_371_000 * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}

function metricsFromCounts(matched: number, falsePositives: number, falseNegatives: number) {
  const precision = matched + falsePositives ? matched / (matched + falsePositives) : null;
  const recall = matched + falseNegatives ? matched / (matched + falseNegatives) : null;
  return {
    precision,
    recall,
    f1: precision !== null && recall !== null && precision + recall > 0
      ? 2 * precision * recall / (precision + recall)
      : precision === 0 || recall === 0 ? 0 : null,
  };
}

function percentile(values: number[], fraction: number): number | null {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(fraction * sorted.length) - 1))];
}

function isExplicitlyPrivate(feature: GeoFeature): boolean {
  return (feature.tags.access === 'private' || feature.tags.access === 'no') &&
    feature.tags.foot !== 'yes' && feature.tags.foot !== 'permissive';
}

interface ProjectedFacility {
  id: string;
  category: ValidationCategory;
  x: number;
  y: number;
  lat: number;
  lon: number;
}

function project(point: { lat: number; lon: number }, center: { lat: number; lon: number }) {
  return {
    x: (point.lon - center.lon) * 111_320 * Math.cos(center.lat * Math.PI / 180),
    y: (point.lat - center.lat) * 110_574,
  };
}

interface FacilityCandidate {
  referenceIndex: number;
  osmIndex: number;
  distanceM: number;
  category: ValidationCategory;
}

function referenceIntersectsBounds(reference: FacilityReferenceRecord, dataset: GeoDataset): boolean {
  if (!reference.polygons?.length) return insideBounds(dataset, reference);
  const positions = reference.polygons.flatMap((polygon) => polygon.flat());
  if (!positions.length) return false;
  const west = Math.min(...positions.map((point) => point[0]));
  const east = Math.max(...positions.map((point) => point[0]));
  const south = Math.min(...positions.map((point) => point[1]));
  const north = Math.max(...positions.map((point) => point[1]));
  return east >= dataset.bounds.west && west <= dataset.bounds.east &&
    north >= dataset.bounds.south && south <= dataset.bounds.north;
}

function coordinateInsideRing(point: [number, number], ring: [number, number][]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
    const a = ring[i];
    const b = ring[j];
    const crosses = ((a[1] > point[1]) !== (b[1] > point[1])) &&
      point[0] < ((b[0] - a[0]) * (point[1] - a[1])) / ((b[1] - a[1]) || Number.EPSILON) + a[0];
    if (crosses) inside = !inside;
  }
  return inside;
}

function pointSegmentDistance(point: { x: number; y: number }, a: { x: number; y: number }, b: { x: number; y: number }): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const denominator = dx * dx + dy * dy;
  const t = denominator === 0 ? 0 : clamp(((point.x - a.x) * dx + (point.y - a.y) * dy) / denominator, 0, 1);
  return Math.hypot(point.x - (a.x + t * dx), point.y - (a.y + t * dy));
}

/** Distance from an OSM representative point to a reference point or polygon boundary. */
function distanceToReferenceGeometry(
  reference: FacilityReferenceRecord,
  osm: ProjectedFacility,
  center: { lat: number; lon: number },
): number {
  if (!reference.polygons?.length) {
    return Math.hypot(project(reference, center).x - osm.x, project(reference, center).y - osm.y);
  }
  const point: [number, number] = [osm.lon, osm.lat];
  let nearest = Infinity;
  for (const polygon of reference.polygons) {
    const outer = polygon[0];
    if (outer && coordinateInsideRing(point, outer) && !polygon.slice(1).some((hole) => coordinateInsideRing(point, hole))) return 0;
    for (const ring of polygon) {
      for (let index = 0; index < ring.length - 1; index += 1) {
        nearest = Math.min(nearest, pointSegmentDistance(
          { x: osm.x, y: osm.y },
          project({ lon: ring[index][0], lat: ring[index][1] }, center),
          project({ lon: ring[index + 1][0], lat: ring[index + 1][1] }, center),
        ));
      }
    }
  }
  return nearest;
}

/** Maximum-cardinality one-to-one matching; candidate order favours shorter offsets. */
function maximumCardinalityMatches(
  candidates: FacilityCandidate[],
  referenceCount: number,
  osmCount: number,
): Array<{ referenceIndex: number; osmIndex: number; distanceM: number; category: ValidationCategory }> {
  const adjacency: FacilityCandidate[][] = Array.from({ length: referenceCount }, () => []);
  const byPair = new Map<string, FacilityCandidate>();
  for (const candidate of candidates) {
    adjacency[candidate.referenceIndex].push(candidate);
    byPair.set(candidate.referenceIndex + ':' + candidate.osmIndex, candidate);
  }
  adjacency.forEach((items) => items.sort((a, b) => a.distanceM - b.distanceM || a.osmIndex - b.osmIndex));
  const pairReference = new Array<number>(referenceCount).fill(-1);
  const pairOsm = new Array<number>(osmCount).fill(-1);
  const distance = new Array<number>(referenceCount).fill(Infinity);
  let shortestAugmentingPath = Infinity;

  const breadthFirstSearch = (): boolean => {
    const queue: number[] = [];
    let head = 0;
    shortestAugmentingPath = Infinity;
    for (let reference = 0; reference < referenceCount; reference += 1) {
      if (pairReference[reference] < 0) { distance[reference] = 0; queue.push(reference); }
      else distance[reference] = Infinity;
    }
    while (head < queue.length) {
      const reference = queue[head++];
      if (distance[reference] >= shortestAugmentingPath) continue;
      for (const candidate of adjacency[reference]) {
        const pairedReference = pairOsm[candidate.osmIndex];
        if (pairedReference < 0) shortestAugmentingPath = distance[reference] + 1;
        else if (distance[pairedReference] === Infinity) {
          distance[pairedReference] = distance[reference] + 1;
          queue.push(pairedReference);
        }
      }
    }
    return shortestAugmentingPath !== Infinity;
  };

  const depthFirstSearch = (reference: number): boolean => {
    for (const candidate of adjacency[reference]) {
      const pairedReference = pairOsm[candidate.osmIndex];
      if (
        (pairedReference < 0 && distance[reference] + 1 === shortestAugmentingPath) ||
        (pairedReference >= 0 && distance[pairedReference] === distance[reference] + 1 && depthFirstSearch(pairedReference))
      ) {
        pairReference[reference] = candidate.osmIndex;
        pairOsm[candidate.osmIndex] = reference;
        return true;
      }
    }
    distance[reference] = Infinity;
    return false;
  };

  while (breadthFirstSearch()) {
    for (let reference = 0; reference < referenceCount; reference += 1) {
      if (pairReference[reference] < 0) depthFirstSearch(reference);
    }
  }

  const matches: Array<{ referenceIndex: number; osmIndex: number; distanceM: number; category: ValidationCategory }> = [];
  pairReference.forEach((osmIndex, referenceIndex) => {
    if (osmIndex < 0) return;
    const candidate = byPair.get(referenceIndex + ':' + osmIndex);
    if (candidate) matches.push(candidate);
  });
  return matches;
}

/**
 * Compares independent reference facilities with OSM-derived mapped facilities.
 * Matching is category-aware and one-to-one, maximizing the number of valid pairs
 * within the selected tolerance. Polygon references use point-in-polygon and
 * point-to-boundary distance against OSM representative points; this is not a
 * polygon-overlap or area-IoU test.
 */
export function compareFacilityInventory(
  dataset: GeoDataset,
  references: FacilityReferenceRecord[],
  requestedToleranceM = 100,
): FacilityValidationResult {
  const toleranceM = clamp(requestedToleranceM, 25, 1000);
  const inAreaReferences = references.filter((item) => referenceIntersectsBounds(item, dataset));
  const osmFacilities: ProjectedFacility[] = dataset.features.flatMap((feature) => {
    if ((feature.kind !== 'amenity' && feature.kind !== 'green') || isExplicitlyPrivate(feature)) return [];
    const category = classifyServiceFeature(feature);
    const point = representativePoint(feature);
    if (!category || (feature.kind === 'green' && category !== 'parks') || !point || !insideBounds(dataset, point)) return [];
    const projected = project(point, dataset.center);
    return [{ id: feature.id, category, ...projected, lat: point.lat, lon: point.lon }];
  });

  const cellSize = toleranceM;
  const buckets = new Map<string, ProjectedFacility[]>();
  for (const item of osmFacilities) {
    const key = item.category + ':' + Math.floor(item.x / cellSize) + ':' + Math.floor(item.y / cellSize);
    const bucket = buckets.get(key) ?? [];
    bucket.push(item);
    buckets.set(key, bucket);
  }

  const candidates: FacilityCandidate[] = [];
  const osmIndexById = new Map(osmFacilities.map((feature, index) => [feature.id, index]));
  inAreaReferences.forEach((reference, referenceIndex) => {
    if (reference.polygons?.length) {
      const positions = reference.polygons.flatMap((polygon) => polygon.flat());
      const padLat = toleranceM / 110_574;
      const padLon = toleranceM / (111_320 * Math.max(0.2, Math.cos(dataset.center.lat * Math.PI / 180)));
      const west = Math.min(...positions.map((point) => point[0])) - padLon;
      const east = Math.max(...positions.map((point) => point[0])) + padLon;
      const south = Math.min(...positions.map((point) => point[1])) - padLat;
      const north = Math.max(...positions.map((point) => point[1])) + padLat;
      osmFacilities.forEach((osm, osmIndex) => {
        if (osm.category !== reference.category || osm.lon < west || osm.lon > east || osm.lat < south || osm.lat > north) return;
        const distanceM = distanceToReferenceGeometry(reference, osm, dataset.center);
        if (distanceM <= toleranceM) candidates.push({ referenceIndex, osmIndex, distanceM, category: reference.category });
      });
      return;
    }

    const point = project(reference, dataset.center);
    const bx = Math.floor(point.x / cellSize);
    const by = Math.floor(point.y / cellSize);
    for (let dx = -1; dx <= 1; dx += 1) {
      for (let dy = -1; dy <= 1; dy += 1) {
        const bucket = buckets.get(reference.category + ':' + (bx + dx) + ':' + (by + dy)) ?? [];
        for (const osm of bucket) {
          const distanceM = Math.hypot(point.x - osm.x, point.y - osm.y);
          if (distanceM <= toleranceM) {
            const osmIndex = osmIndexById.get(osm.id);
            if (osmIndex !== undefined) candidates.push({ referenceIndex, osmIndex, distanceM, category: reference.category });
          }
        }
      }
    }
  });

  const matchedPairs = maximumCardinalityMatches(candidates, inAreaReferences.length, osmFacilities.length);
  const matches: FacilityValidationResult['matches'] = matchedPairs.map((candidate) => ({
    referenceId: inAreaReferences[candidate.referenceIndex].id,
    osmId: osmFacilities[candidate.osmIndex].id,
    category: candidate.category,
    distanceM: candidate.distanceM,
  }));
  const matched = matches.length;
  const falsePositives = osmFacilities.length - matched;
  const falseNegatives = inAreaReferences.length - matched;
  const overall = metricsFromCounts(matched, falsePositives, falseNegatives);
  const categories = CATEGORY_IDS.map((category) => {
    const referenceCount = inAreaReferences.filter((item) => item.category === category).length;
    const osmCount = osmFacilities.filter((item) => item.category === category).length;
    const categoryMatches = matches.filter((item) => item.category === category).length;
    const counts = metricsFromCounts(categoryMatches, osmCount - categoryMatches, referenceCount - categoryMatches);
    return {
      category, referenceCount, osmCount, matched: categoryMatches,
      falsePositives: osmCount - categoryMatches, falseNegatives: referenceCount - categoryMatches,
      ...counts,
    };
  });
  const distances = matches.map((item) => item.distanceM);
  return {
    generatedAt: new Date().toISOString(),
    toleranceM,
    inputCount: references.length,
    referenceWithinArea: inAreaReferences.length,
    referenceOutsideArea: references.length - inAreaReferences.length,
    osmFacilityCount: osmFacilities.length,
    matched,
    falsePositives,
    falseNegatives,
    ...overall,
    medianMatchDistanceM: percentile(distances, 0.5),
    percentile95MatchDistanceM: percentile(distances, 0.95),
    categories,
    matches,
  };
}

/**
 * Compares observed walking-time records with the nearest NEXUS accessibility
 * grid sample. Grid cells are reusable matching references; this is not a
 * one-to-one trip-path comparison. Benchmark definitions must be comparable.
 */
export function compareAccessObservations(
  analysis: AccessibilityAnalysis,
  references: AccessObservationRecord[],
  requestedToleranceM = 150,
): AccessValidationResult {
  const matchToleranceM = clamp(requestedToleranceM, 25, 1000);
  const sampleBounds = analysis.samples.reduce((bounds, sample) => ({
    south: Math.min(bounds.south, sample.lat),
    north: Math.max(bounds.north, sample.lat),
    west: Math.min(bounds.west, sample.lon),
    east: Math.max(bounds.east, sample.lon),
  }), { south: Infinity, north: -Infinity, west: Infinity, east: -Infinity });
  const latitudePadding = (analysis.sampleSpacingM / 2) / 110_574;
  const longitudePadding = (analysis.sampleSpacingM / 2) /
    (111_320 * Math.max(0.2, Math.cos((sampleBounds.south + sampleBounds.north) / 2 * Math.PI / 180)));
  const bounds = (point: { lat: number; lon: number }) => analysis.samples.length > 0 &&
    point.lat >= sampleBounds.south - latitudePadding &&
    point.lat <= sampleBounds.north + latitudePadding &&
    point.lon >= sampleBounds.west - longitudePadding &&
    point.lon <= sampleBounds.east + longitudePadding;

  const inArea = references.filter(bounds);
  const pairs: AccessValidationResult['pairs'] = [];
  let tooFarFromGrid = 0;
  let noModelRoute = 0;

  if (analysis.samples.length > 0) {
    const projectionCenter = analysis.samples[0];
    const bucketSizeM = Math.max(matchToleranceM, analysis.sampleSpacingM || matchToleranceM);
    const sampleBuckets = new Map<string, AccessibilityAnalysis['samples']>();
    for (const sample of analysis.samples) {
      const position = project(sample, projectionCenter);
      const key = Math.floor(position.x / bucketSizeM) + ':' + Math.floor(position.y / bucketSizeM);
      const bucket = sampleBuckets.get(key) ?? [];
      bucket.push(sample);
      sampleBuckets.set(key, bucket);
    }

    for (const reference of inArea) {
      const position = project(reference, projectionCenter);
      const baseX = Math.floor(position.x / bucketSizeM);
      const baseY = Math.floor(position.y / bucketSizeM);
      const radius = Math.ceil(matchToleranceM / bucketSizeM) + 1;
      let nearest: AccessibilityAnalysis['samples'][number] | null = null;
      let nearestDistance = Infinity;
      for (let dx = -radius; dx <= radius; dx += 1) {
        for (let dy = -radius; dy <= radius; dy += 1) {
          for (const sample of sampleBuckets.get((baseX + dx) + ':' + (baseY + dy)) ?? []) {
            const distanceM = haversineMeters(reference, { lat: sample.lat, lon: sample.lon });
            if (distanceM < nearestDistance) {
              nearestDistance = distanceM;
              nearest = sample;
            }
          }
        }
      }
      if (!nearest || nearestDistance > matchToleranceM) {
        tooFarFromGrid += 1;
        continue;
      }
      const distance = nearest.distancesM[reference.category];
      if (distance === null) {
        noModelRoute += 1;
        continue;
      }
      const modelMinutes = distance / 1000 / analysis.walkingSpeedKph * 60;
      pairs.push({
        observationId: reference.id,
        category: reference.category,
        observedMinutes: reference.observedMinutes,
        modelMinutes,
        errorMinutes: modelMinutes - reference.observedMinutes,
        gridOffsetM: nearestDistance,
      });
    }
  } else {
    tooFarFromGrid = inArea.length;
  }

  const errors = pairs.map((pair) => pair.errorMinutes);
  const absoluteErrors = errors.map(Math.abs);
  const maeMinutes = absoluteErrors.length
    ? absoluteErrors.reduce((sum, value) => sum + value, 0) / absoluteErrors.length
    : null;
  const rmseMinutes = errors.length
    ? Math.sqrt(errors.reduce((sum, value) => sum + value ** 2, 0) / errors.length)
    : null;
  const meanBiasMinutes = errors.length
    ? errors.reduce((sum, value) => sum + value, 0) / errors.length
    : null;
  const medianAbsoluteErrorMinutes = percentile(absoluteErrors, 0.5);
  const observed = pairs.map((pair) => pair.observedMinutes);
  const predicted = pairs.map((pair) => pair.modelMinutes);
  let pearsonCorrelation: number | null = null;
  if (pairs.length >= 3) {
    const observedMean = observed.reduce((sum, value) => sum + value, 0) / observed.length;
    const predictedMean = predicted.reduce((sum, value) => sum + value, 0) / predicted.length;
    const covariance = pairs.reduce(
      (sum, _, index) => sum + (observed[index] - observedMean) * (predicted[index] - predictedMean),
      0,
    );
    const observedVariance = observed.reduce((sum, value) => sum + (value - observedMean) ** 2, 0);
    const predictedVariance = predicted.reduce((sum, value) => sum + (value - predictedMean) ** 2, 0);
    if (observedVariance > 0 && predictedVariance > 0) {
      pearsonCorrelation = covariance / Math.sqrt(observedVariance * predictedVariance);
    }
  }

  return {
    generatedAt: new Date().toISOString(),
    matchToleranceM,
    walkingSpeedKph: analysis.walkingSpeedKph,
    inputCount: references.length,
    observationsWithinArea: inArea.length,
    observationsOutsideArea: references.length - inArea.length,
    matched: pairs.length,
    tooFarFromGrid,
    noModelRoute,
    maeMinutes,
    rmseMinutes,
    meanBiasMinutes,
    medianAbsoluteErrorMinutes,
    pearsonCorrelation,
    pairs,
  };
}
