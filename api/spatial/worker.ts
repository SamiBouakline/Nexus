import { getSpatialPool } from '../../src/server/spatial-db';

export const config = { maxDuration: 45 };

const env = (globalThis as typeof globalThis & {
  process?: { env?: Record<string, string | undefined> };
}).process?.env ?? {};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' },
  });
}

export async function POST(request: Request): Promise<Response> {
  const token = env.NEXUS_SPATIAL_WORKER_TOKEN;
  if (!token || request.headers.get('authorization') !== 'Bearer ' + token) {
    return json({ error: 'Spatial worker is not authorized.' }, 401);
  }
  const pool = getSpatialPool();
  if (!pool) return json({ error: 'PostGIS is not configured.' }, 503);
  const client = await pool.connect();
  let jobId: string | null = null;
  try {
    await client.query('BEGIN');
    const claimed = await client.query(
      `WITH candidate AS (
         SELECT id FROM nexus_spatial_jobs
         WHERE (status = 'queued' OR (status = 'running' AND lease_expires_at < now())) AND attempts < 5
         ORDER BY created_at
         FOR UPDATE SKIP LOCKED
         LIMIT 1
       )
       UPDATE nexus_spatial_jobs AS jobs
       SET status = 'running', attempts = attempts + 1, started_at = now(), lease_expires_at = now() + interval '60 seconds', error = NULL
       FROM candidate
       WHERE jobs.id = candidate.id
       RETURNING jobs.id, jobs.payload`,
    );
    if (!claimed.rowCount) {
      await client.query('COMMIT');
      return json({ status: 'idle', message: 'No queued spatial jobs.' });
    }
    jobId = claimed.rows[0].id as string;
    const payload = claimed.rows[0].payload as { name?: string; geometry?: unknown };
    const geometryJson = JSON.stringify(payload.geometry);
    await client.query('COMMIT');

    const measured = await client.query(
      `WITH source AS (
         SELECT ST_SetSRID(ST_GeomFromGeoJSON($1), 4326) AS geom
       ), repaired AS (
         SELECT ST_CollectionExtract(ST_MakeValid(geom), 3) AS geom FROM source
       )
       SELECT
         NOT ST_IsEmpty(geom) AS non_empty,
         ST_IsValid(geom) AS valid,
         ST_Area(geom::geography) / 1000000.0 AS area_km2,
         ST_Perimeter(geom::geography) / 1000.0 AS perimeter_km,
         ST_AsGeoJSON(ST_Centroid(geom)) AS centroid_geojson,
         ST_AsGeoJSON(ST_Envelope(geom)) AS envelope_geojson
       FROM repaired`,
      [geometryJson],
    );
    const result = measured.rows[0];
    if (!result?.non_empty) throw new Error('Geometry repair produced an empty polygon.');
    const report = {
      name: payload.name ?? 'Spatial study',
      geometryType: 'Polygon or MultiPolygon',
      validAfterRepair: result.valid,
      areaSquareKilometres: Number(result.area_km2),
      perimeterKilometres: Number(result.perimeter_km),
      centroid: JSON.parse(result.centroid_geojson),
      envelope: JSON.parse(result.envelope_geojson),
      method: 'PostGIS ST_MakeValid, geography-area/perimeter and centroid/envelope operations.',
      caveat: 'Area/perimeter use WGS84 geography geodesic calculations; this job does not perform parcel conflation or infer missing features.',
    };
    await client.query(
      'INSERT INTO nexus_spatial_job_results (job_id, result) VALUES ($1, $2::jsonb) ON CONFLICT (job_id) DO UPDATE SET result = EXCLUDED.result, completed_at = now()',
      [jobId, JSON.stringify(report)],
    );
    await client.query("UPDATE nexus_spatial_jobs SET status = 'succeeded', finished_at = now(), lease_expires_at = NULL WHERE id = $1", [jobId]);
    return json({ status: 'succeeded', jobId, result: report });
  } catch (error) {
    if (jobId) {
      try {
        await client.query(
          "UPDATE nexus_spatial_jobs SET status = CASE WHEN attempts >= 5 THEN 'failed' ELSE 'queued' END, error = $2, finished_at = now(), lease_expires_at = NULL WHERE id = $1",
          [jobId, (error instanceof Error ? error.message : 'Spatial worker failed.').slice(0, 1000)],
        );
      } catch { /* Preserve the original worker failure. */ }
    }
    return json({ status: 'failed', jobId, error: error instanceof Error ? error.message : 'Spatial worker failed.' }, 500);
  } finally {
    client.release();
  }
}
