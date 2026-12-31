export const config = { maxDuration: 15 };

const TORONTO_SERVICE = 'https://gis.toronto.ca/arcgis/rest/services/cot_geospatial3/MapServer';
const TORONTO_EXTENT = { west: -79.85, south: 43.40, east: -79.05, north: 43.90 };

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'public, s-maxage=1800, stale-while-revalidate=3600', 'X-Content-Type-Options': 'nosniff' },
  });
}

function coordinate(params: URLSearchParams, key: string, limit: number): number | null {
  const raw = params.get(key);
  if (!raw) return null;
  const value = Number(raw);
  return Number.isFinite(value) && Math.abs(value) <= limit ? value : null;
}

function intersects(a: typeof TORONTO_EXTENT, b: typeof TORONTO_EXTENT): boolean {
  return a.west <= b.east && a.east >= b.west && a.south <= b.north && a.north >= b.south;
}

async function countLayer(layerId: 9 | 10, bounds: typeof TORONTO_EXTENT): Promise<number> {
  const query = new URLSearchParams({
    where: '1=1',
    geometry: [bounds.west, bounds.south, bounds.east, bounds.north].join(','),
    geometryType: 'esriGeometryEnvelope',
    inSR: '4326',
    spatialRel: 'esriSpatialRelIntersects',
    returnCountOnly: 'true',
    f: 'json',
  });
  const response = await fetch(TORONTO_SERVICE + '/' + layerId + '/query?' + query.toString(), {
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(8_000),
    redirect: 'error',
  });
  if (!response.ok) throw new Error('City of Toronto layer ' + layerId + ' returned HTTP ' + response.status + '.');
  const payload = await response.json() as { count?: number; error?: { message?: string } };
  if (payload.error) throw new Error(payload.error.message ?? 'ArcGIS query returned an error.');
  if (!Number.isInteger(payload.count) || (payload.count ?? -1) < 0) throw new Error('City of Toronto layer ' + layerId + ' returned an invalid feature count.');
  return payload.count!;
}

export async function GET(request: Request): Promise<Response> {
  const params = new URL(request.url).searchParams;
  const west = coordinate(params, 'west', 180);
  const south = coordinate(params, 'south', 90);
  const east = coordinate(params, 'east', 180);
  const north = coordinate(params, 'north', 90);
  if (west === null || south === null || east === null || north === null ||
      west >= east || south >= north || east - west > 2 || north - south > 2) {
    return json({ error: 'Provide an ordered WGS84 bounding envelope no larger than 2 degrees per side.' }, 400);
  }
  const bounds = { west, south, east, north };
  if (!intersects(bounds, TORONTO_EXTENT)) {
    return json({ available: false, reason: 'No built-in municipal tree layer is configured for this study area.' });
  }
  const [treedArea, treePoints] = await Promise.allSettled([
    countLayer(9, bounds),
    countLayer(10, bounds),
  ]);
  const errors: string[] = [];
  if (treedArea.status === 'rejected') errors.push(treedArea.reason instanceof Error ? treedArea.reason.message : 'Treed-area query failed.');
  if (treePoints.status === 'rejected') errors.push(treePoints.reason instanceof Error ? treePoints.reason.message : 'Tree-point query failed.');
  if (treedArea.status === 'rejected' && treePoints.status === 'rejected') {
    return json({ available: false, error: 'The City of Toronto tree inventory could not be queried.', warnings: errors }, 502);
  }
  return json({
    available: true,
    fetchedAt: new Date().toISOString(),
    studyBounds: bounds,
    treedAreaPolygons: treedArea.status === 'fulfilled' ? { intersectingFeatureCount: treedArea.value, geometryType: 'polygon' } : null,
    treePoints: treePoints.status === 'fulfilled' ? { intersectingFeatureCount: treePoints.value, geometryType: 'point' } : null,
    source: {
      publisher: 'City of Toronto',
      service: TORONTO_SERVICE,
      treedAreaLayer: TORONTO_SERVICE + '/9',
      treePointLayer: TORONTO_SERVICE + '/10',
      licence: 'Open Government Licence - Toronto',
      interpretation: 'Counts of municipal topographic features intersecting the study-area bounding envelope. Treed-area polygons represent mapped physical treed areas; tree points represent identifiable individual tree features extracted from high-resolution aerial imagery/LiDAR.',
      limitations: 'Counts are envelope-based, not clipped study-boundary area or canopy percentage. The tree inventory is incomplete in shadowed areas and near tall buildings; tree points and treed-area polygons are not a full census of private, park or natural-area trees. Use the source maintenance fields and metadata for local vintage/quality checks.',
      dataPortal: 'https://open.toronto.ca/dataset/topographic-mapping-treed-area/',
      treePointPortal: 'https://open.toronto.ca/dataset/topographic-mapping-physical-location-of-trees/',
    },
    warnings: errors,
  });
}
