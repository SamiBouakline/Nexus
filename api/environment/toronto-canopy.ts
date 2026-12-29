import { geoJsonPolygonAreaWithinBounds, sphericalBoundsAreaSquareMeters } from '../../src/geography/canopy-geometry';

export const config = { maxDuration: 30 };

type Bounds = { west: number; south: number; east: number; north: number };
type ArcGisFeature = {
  geometry?: unknown;
  properties?: Record<string, unknown>;
};
type ArcGisResponse = {
  features?: ArcGisFeature[];
  exceededTransferLimit?: boolean;
  error?: { message?: string };
};

const SERVICE_URL = 'https://gis.toronto.ca/arcgis/rest/services/cot_geospatial3/FeatureServer/9/query';
const SOURCE_URL = 'https://open.toronto.ca/dataset/topographic-mapping-treed-area/';
const SERVICE_DATASET_DATE = '2019-10-18';
const CITY_EXTENT = { west: -79.638814, south: 43.582155, east: -79.121396, north: 43.852888 };
const PAGE_SIZE = 250;
const MAX_FEATURES = 5_000;

function json(body: unknown, status = 200, cache = 'public, max-age=1800, s-maxage=1800, stale-while-revalidate=3600') {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': cache, 'X-Content-Type-Options': 'nosniff' },
  });
}

function numberParam(params: URLSearchParams, key: string): number {
  const value = params.get(key);
  return value === null ? NaN : Number(value);
}

function validateBounds(bounds: Bounds): string | null {
  if (![bounds.west, bounds.south, bounds.east, bounds.north].every(Number.isFinite)) return 'Provide west, south, east and north WGS84 study bounds.';
  if (bounds.west < -180 || bounds.east > 180 || bounds.south < -90 || bounds.north > 90 ||
      bounds.west >= bounds.east || bounds.south >= bounds.north) return 'Study bounds are not a valid WGS84 rectangle.';
  if (bounds.east - bounds.west > 0.15 || bounds.north - bounds.south > 0.15) return 'Canopy requests are limited to neighbourhood-scale study bounds (0.15 degrees per side).';
  return null;
}

function intersectBounds(a: Bounds, b: Bounds): Bounds | null {
  const result = {
    west: Math.max(a.west, b.west),
    south: Math.max(a.south, b.south),
    east: Math.min(a.east, b.east),
    north: Math.min(a.north, b.north),
  };
  return result.west < result.east && result.south < result.north ? result : null;
}

function maxMaintenanceTimestamp(features: ArcGisFeature[]): string | null {
  let latest = 0;
  for (const feature of features) {
    const value = feature.properties?.LAST_GEOMETRY_MAINT;
    const timestamp = typeof value === 'number' ? value
      : typeof value === 'string' ? Date.parse(value) : NaN;
    if (Number.isFinite(timestamp) && timestamp > latest) latest = timestamp;
  }
  return latest > 0 ? new Date(latest).toISOString() : null;
}

async function fetchPage(bounds: Bounds, offset: number): Promise<ArcGisResponse> {
  const url = new URL(SERVICE_URL);
  url.search = new URLSearchParams({
    where: '1=1',
    geometry: [bounds.west, bounds.south, bounds.east, bounds.north].join(','),
    geometryType: 'esriGeometryEnvelope',
    inSR: '4326',
    spatialRel: 'esriSpatialRelIntersects',
    outFields: 'OBJECTID,SUBTYPE_DESC,LAST_GEOMETRY_MAINT,LAST_ATTRIBUTE_MAINT',
    returnGeometry: 'true',
    outSR: '4326',
    resultRecordCount: String(PAGE_SIZE),
    resultOffset: String(offset),
    orderByFields: 'OBJECTID ASC',
    f: 'geojson',
  }).toString();

  const response = await fetch(url, {
    headers: { Accept: 'application/geo+json, application/json' },
    signal: AbortSignal.timeout(12_000),
  });
  if (!response.ok) throw new Error('Toronto GIS returned HTTP ' + response.status + '.');
  return response.json() as Promise<ArcGisResponse>;
}

/**
 * Provides an archived municipal treed-area layer as an explicitly dated
 * historical canopy-footprint reference. It is not presented as current land cover.
 */
export async function GET(request: Request): Promise<Response> {
  if (request.method !== 'GET') return json({ error: 'Use GET to retrieve the municipal canopy reference.' }, 405);
  const params = new URL(request.url).searchParams;
  const bounds = {
    west: numberParam(params, 'west'),
    south: numberParam(params, 'south'),
    east: numberParam(params, 'east'),
    north: numberParam(params, 'north'),
  };
  const validationError = validateBounds(bounds);
  if (validationError) return json({ error: validationError }, 400);
  const queryBounds = intersectBounds(bounds, CITY_EXTENT);
  if (!queryBounds) return json({ error: 'The historical Toronto treed-area layer does not intersect this study area.' }, 422);

  try {
    const features: ArcGisFeature[] = [];
    let offset = 0;
    let exceeded = false;
    while (features.length < MAX_FEATURES) {
      const page = await fetchPage(queryBounds, offset);
      if (page.error) throw new Error(page.error.message || 'Toronto GIS returned a query error.');
      const items = page.features ?? [];
      if (!items.length) break;
      features.push(...items);
      offset += items.length;
      if (items.length < PAGE_SIZE) break;
      if (page.exceededTransferLimit) exceeded = true;
    }
    if (features.length >= MAX_FEATURES) exceeded = true;

    const mappedTreeAreaM2 = features.reduce((total, feature) =>
      total + geoJsonPolygonAreaWithinBounds(feature.geometry, bounds), 0);
    const studyBoundsAreaM2 = sphericalBoundsAreaSquareMeters(bounds);
    const categoryCounts = new Map<string, number>();
    for (const feature of features) {
      const subtype = typeof feature.properties?.SUBTYPE_DESC === 'string'
        ? feature.properties.SUBTYPE_DESC : 'Unclassified';
      categoryCounts.set(subtype, (categoryCounts.get(subtype) ?? 0) + 1);
    }

    return json({
      schema: 'nexus-treed-area-observation/1.0',
      source: {
        name: 'City of Toronto — Topographic Mapping: Treed Area',
        sourceUrl: SOURCE_URL,
        serviceUrl: 'https://gis.toronto.ca/arcgis/rest/services/cot_geospatial3/FeatureServer/9',
        licence: 'Open Government Licence – Toronto',
        sourceLastRefreshed: SERVICE_DATASET_DATE,
        methodology: 'Aerial-photo / LiDAR-derived polygon layer representing visually identifiable physical tree area.',
      },
      retrievedAt: new Date().toISOString(),
      studyBounds: bounds,
      queryBounds,
      complete: !exceeded,
      featureCount: features.length,
      mappedTreeAreaSquareMeters: mappedTreeAreaM2,
      mappedTreeAreaSquareKilometers: mappedTreeAreaM2 / 1_000_000,
      studyBoundsAreaSquareMeters: studyBoundsAreaM2,
      mappedTreeFootprintFractionPercent: studyBoundsAreaM2 > 0 ? mappedTreeAreaM2 / studyBoundsAreaM2 * 100 : null,
      latestFeatureGeometryMaintenance: maxMaintenanceTimestamp(features),
      categories: [...categoryCounts.entries()].map(([category, count]) => ({ category, count })).sort((a, b) => b.count - a.count),
      limitations: [
        'The Toronto Open Data Portal lists this treed-area dataset as last refreshed on 18 October 2019. It is a historical reference, not a current 2026 canopy inventory.',
        'The mapped polygon footprint is divided by the rectangular study bounding box; it is not a parcel-weighted canopy percentage and does not represent every tree canopy surface.',
        'The source describes automated aerial/LiDAR extraction. Features obscured by tall buildings or deep shadows may be missing, and later removals or growth may not be reflected.',
        'The polygons are clipped to the study bounds using spherical WGS84 area calculations. The result is a neighbourhood-scale screening estimate; validate with a projected GIS overlay before publication.',
        exceeded ? 'The service query reached the 5,000-feature safety cap; areas and fractions are lower bounds and must not be treated as complete.' : 'Feature retrieval completed within the configured pagination and size limits.',
      ],
    });
  } catch (cause) {
    return json({ error: cause instanceof Error ? cause.message : 'Could not retrieve the Toronto canopy reference.' }, 502);
  }
}
