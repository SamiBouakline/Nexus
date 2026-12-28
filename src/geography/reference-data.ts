import type { FacilityReferenceRecord, ValidationCategory } from './validation';

type Position = [number, number];
type PolygonCoordinates = Position[][];

interface GeoJsonFeature {
  type: 'Feature';
  id?: string | number;
  properties?: Record<string, unknown> | null;
  geometry?: { type: string; coordinates?: unknown } | null;
}

interface GeoJsonCollection {
  type: 'FeatureCollection';
  features: GeoJsonFeature[];
  crs?: { properties?: { name?: string } };
}

export interface ReferenceImportResult {
  records: FacilityReferenceRecord[];
  featureCount: number;
  geometryCounts: { points: number; multipoints: number; polygons: number; multipolygons: number };
  warnings: string[];
}

const MAX_RECORDS = 10_000;
const MAX_FILE_BYTES = 50 * 1024 * 1024;
const MAX_RING_VERTICES = 100_000;

function textValue(value: unknown): string {
  return value === null || value === undefined ? '' : String(value).trim();
}

function categoryFrom(value: unknown, fallback: ValidationCategory): ValidationCategory {
  const normalized = textValue(value).toLowerCase().replace(/[_-]+/g, ' ');
  if (/community|civic|recreation centre|recreation center|community centre|community center/.test(normalized)) return 'community';
  if (/park|garden|green space|playground|open space/.test(normalized)) return 'parks';
  if (/education|school|university|college|kindergarten|library/.test(normalized)) return 'education';
  if (/hospital|clinic|health|doctor|pharmacy|medical|dentist/.test(normalized)) return 'healthcare';
  if (/grocery|supermarket|food store|convenience/.test(normalized)) return 'groceries';
  if (/transit|station|bus stop|subway|rail|transport/.test(normalized)) return 'transit';
  return fallback;
}

function propertyValue(properties: Record<string, unknown>, keys: string[]): unknown {
  const byLower = new Map(Object.entries(properties).map(([key, value]) => [key.toLowerCase(), value]));
  for (const key of keys) {
    const value = byLower.get(key.toLowerCase());
    if (value !== undefined && value !== null && String(value).trim() !== '') return value;
  }
  return undefined;
}

function validatePosition(value: unknown, label: string): Position {
  if (!Array.isArray(value) || value.length < 2) throw new Error(label + ': expected a [longitude, latitude] coordinate.');
  const lon = Number(value[0]);
  const lat = Number(value[1]);
  if (!Number.isFinite(lon) || !Number.isFinite(lat) || Math.abs(lon) > 180 || Math.abs(lat) > 90) {
    throw new Error(label + ': coordinates must be WGS84 longitude/latitude (EPSG:4326).');
  }
  return [lon, lat];
}

function cleanRing(value: unknown, label: string): Position[] {
  if (!Array.isArray(value) || value.length < 4) throw new Error(label + ': polygon rings need at least four positions.');
  if (value.length > MAX_RING_VERTICES) throw new Error(label + ': polygon ring exceeds the 100,000-vertex safety limit.');
  const ring = value.map((position, index) => validatePosition(position, label + ' position ' + (index + 1)));
  const first = ring[0];
  const last = ring[ring.length - 1];
  if (first[0] !== last[0] || first[1] !== last[1]) ring.push([first[0], first[1]]);
  return ring;
}

function ringCentroid(ring: Position[]): Position {
  let areaTwice = 0;
  let x = 0;
  let y = 0;
  for (let i = 0; i < ring.length - 1; i += 1) {
    const cross = ring[i][0] * ring[i + 1][1] - ring[i + 1][0] * ring[i][1];
    areaTwice += cross;
    x += (ring[i][0] + ring[i + 1][0]) * cross;
    y += (ring[i][1] + ring[i + 1][1]) * cross;
  }
  if (Math.abs(areaTwice) < 1e-14) {
    const points = ring.slice(0, -1);
    return [points.reduce((sum, p) => sum + p[0], 0) / points.length, points.reduce((sum, p) => sum + p[1], 0) / points.length];
  }
  return [x / (3 * areaTwice), y / (3 * areaTwice)];
}

function safeCollection(input: unknown): GeoJsonFeature[] {
  if (!input || typeof input !== 'object') throw new Error('The file does not contain a GeoJSON object.');
  const root = input as Record<string, unknown>;
  if (root.type === 'FeatureCollection' && Array.isArray(root.features)) return root.features as GeoJsonFeature[];
  if (root.type === 'Feature') return [root as unknown as GeoJsonFeature];
  throw new Error('Expected a GeoJSON FeatureCollection or Feature.');
}

export function parseReferenceGeoJson(input: unknown, fallbackCategory: ValidationCategory = 'parks'): ReferenceImportResult {
  const root = input as GeoJsonCollection;
  if (root?.crs?.properties?.name) {
    const crs = root.crs.properties.name;
    if (!/4326|CRS:?84|WGS.?84/i.test(crs)) {
      throw new Error('This GeoJSON declares ' + crs + '. Re-export it as WGS84 longitude/latitude (EPSG:4326) before importing.');
    }
  }
  const features = safeCollection(input);
  if (features.length > MAX_RECORDS) throw new Error('This file contains more than ' + MAX_RECORDS.toLocaleString() + ' features. Clip it to the study area and retry.');
  const records: FacilityReferenceRecord[] = [];
  const warnings: string[] = [];
  let fallbackCategoryCount = 0;
  const geometryCounts = { points: 0, multipoints: 0, polygons: 0, multipolygons: 0 };

  features.forEach((feature, featureIndex) => {
    const geometry = feature?.geometry;
    if (!geometry || !geometry.type) { warnings.push('Feature ' + (featureIndex + 1) + ' has no geometry and was skipped.'); return; }
    const properties = feature.properties && typeof feature.properties === 'object' ? feature.properties : {};
    const rawCategory = propertyValue(properties, ['category', 'service_category', 'facility_type', 'asset_type', 'type', 'amenity', 'leisure', 'landuse', 'classification']);
    const inferredCategory = categoryFrom(rawCategory, fallbackCategory);
    const categoryWasMapped = !!rawCategory && (
      ['education', 'healthcare', 'groceries', 'parks', 'transit', 'community'].includes(textValue(rawCategory).toLowerCase()) ||
      /park|garden|green space|playground|open space|community|civic|recreation centre|recreation center|community centre|community center|school|university|college|kindergarten|library|education|hospital|clinic|health|doctor|pharmacy|medical|dentist|grocery|supermarket|food store|convenience|transit|station|bus stop|subway|rail|transport/i.test(textValue(rawCategory))
    );
    if (!categoryWasMapped) fallbackCategoryCount += 1;
    const category = inferredCategory;
    const idValue = feature.id ?? propertyValue(properties, ['id', 'fid', 'objectid', 'facility_id', 'asset_id']);
    const name = textValue(propertyValue(properties, ['name', 'asset_name', 'facility_name', 'park_name', 'site_name', 'label']));
    const baseId = textValue(idValue) || 'reference-' + (featureIndex + 1);
    const append = (id: string, position: Position, polygons?: PolygonCoordinates[]) => {
      records.push({ id, name, category, lon: position[0], lat: position[1], ...(polygons ? { polygons } : {}) });
    };
    const coordinates = geometry.coordinates;
    if (geometry.type === 'Point') {
      geometryCounts.points += 1;
      append(baseId, validatePosition(coordinates, 'Feature ' + (featureIndex + 1)));
    } else if (geometry.type === 'MultiPoint') {
      if (!Array.isArray(coordinates)) throw new Error('Feature ' + (featureIndex + 1) + ': invalid MultiPoint coordinates.');
      geometryCounts.multipoints += 1;
      coordinates.forEach((position, index) => append(baseId + ':' + (index + 1), validatePosition(position, 'Feature ' + (featureIndex + 1))));
    } else if (geometry.type === 'Polygon') {
      if (!Array.isArray(coordinates) || !coordinates.length) throw new Error('Feature ' + (featureIndex + 1) + ': invalid Polygon coordinates.');
      const rings = (coordinates as unknown[]).map((ring, index) => cleanRing(ring, 'Feature ' + (featureIndex + 1) + ' ring ' + (index + 1)));
      geometryCounts.polygons += 1;
      append(baseId, ringCentroid(rings[0]), [rings]);
    } else if (geometry.type === 'MultiPolygon') {
      if (!Array.isArray(coordinates) || !coordinates.length) throw new Error('Feature ' + (featureIndex + 1) + ': invalid MultiPolygon coordinates.');
      const polygons = (coordinates as unknown[]).map((polygon, polygonIndex) => {
        if (!Array.isArray(polygon) || !polygon.length) throw new Error('Feature ' + (featureIndex + 1) + ': invalid polygon part.');
        return polygon.map((ring, ringIndex) => cleanRing(ring, 'Feature ' + (featureIndex + 1) + ' polygon ' + (polygonIndex + 1) + ' ring ' + (ringIndex + 1)));
      });
      geometryCounts.multipolygons += 1;
      const totalVertices = polygons.flatMap((polygon) => polygon[0]).length;
      const centroid = polygons.reduce((acc, polygon) => {
        const c = ringCentroid(polygon[0]);
        const weight = polygon[0].length - 1;
        return [acc[0] + c[0] * weight, acc[1] + c[1] * weight];
      }, [0, 0]);
      append(baseId, [centroid[0] / Math.max(1, totalVertices), centroid[1] / Math.max(1, totalVertices)], polygons);
    } else {
      warnings.push('Feature ' + (featureIndex + 1) + ' uses ' + geometry.type + '; only Point, MultiPoint, Polygon and MultiPolygon are accepted for facility comparison.');
    }
    if (records.length > MAX_RECORDS) throw new Error('This file expands to more than ' + MAX_RECORDS.toLocaleString() + ' reference records. Clip it to the study area and retry.');
  });

  if (!records.length) throw new Error('No usable point or polygon facilities were found. Check geometry types and coordinates.');
  if (fallbackCategoryCount > 0) {
    warnings.push(fallbackCategoryCount.toLocaleString() + ' feature(s) had no recognized category value and were assigned to the selected fallback (' + fallbackCategory + '). Review these records before interpreting agreement.');
  }
  return { records, featureCount: features.length, geometryCounts, warnings };
}

export async function parseReferenceDataFile(file: File, fallbackCategory: ValidationCategory = 'parks'): Promise<ReferenceImportResult> {
  if (file.size <= 0) throw new Error('The selected file is empty.');
  if (file.size > MAX_FILE_BYTES) throw new Error('Files larger than 50 MB are not accepted. Clip the source to the study area and retry.');
  const filename = file.name.toLowerCase();
  if (filename.endsWith('.zip')) {
    try {
      const module = await import('shpjs');
      const geoJson = await module.default(await file.arrayBuffer());
      const objects = Array.isArray(geoJson) ? geoJson : [geoJson];
      const combined: GeoJsonFeature[] = [];
      for (const item of objects) {
        const features = safeCollection(item);
        combined.push(...features);
        if (combined.length > MAX_RECORDS) throw new Error('The Shapefile archive expands to more than ' + MAX_RECORDS.toLocaleString() + ' features. Clip it to the study area and retry.');
      }
      return parseReferenceGeoJson({ type: 'FeatureCollection', features: combined }, fallbackCategory);
    } catch (error) {
      throw new Error(error instanceof Error ? error.message : 'Could not parse the zipped Shapefile. Include .shp, .shx, .dbf and .prj files in the ZIP archive.');
    }
  }
  if (!filename.endsWith('.geojson') && !filename.endsWith('.json')) {
    throw new Error('Choose a .geojson, .json or zipped Shapefile (.zip) file.');
  }
  let parsed: unknown;
  try { parsed = JSON.parse(await file.text()); }
  catch { throw new Error('The selected file is not valid JSON / GeoJSON.'); }
  return parseReferenceGeoJson(parsed, fallbackCategory);
}
