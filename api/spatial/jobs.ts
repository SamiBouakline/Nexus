import { getSpatialPool } from '../../src/server/spatial-db';

export const config = { maxDuration: 15 };

const env = (globalThis as typeof globalThis & {
  process?: { env?: Record<string, string | undefined> };
}).process?.env ?? {};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' },
  });
}

function authorized(request: Request): boolean {
  const token = env.NEXUS_SPATIAL_API_TOKEN;
  return Boolean(token && request.headers.get('authorization') === 'Bearer ' + token);
}

function validPolygonGeometry(value: unknown): value is { type: 'Polygon' | 'MultiPolygon'; coordinates: unknown[] } {
  if (!value || typeof value !== 'object') return false;
  const geometry = value as Record<string, unknown>;
  if (geometry.type !== 'Polygon' && geometry.type !== 'MultiPolygon') return false;
  if (!Array.isArray(geometry.coordinates)) return false;
  let points = 0;
  const visit = (node: unknown, depth: number): boolean => {
    if (!Array.isArray(node) || depth > 5) return false;
    if (node.length === 2 && node.every((coordinate) => typeof coordinate === 'number' && Number.isFinite(coordinate))) {
      points += 1;
      return Math.abs(node[0]) <= 180 && Math.abs(node[1]) <= 90 && points <= 50_000;
    }
    return node.every((child) => visit(child, depth + 1));
  };
  return visit(geometry.coordinates, 0) && points >= 4;
}

export async function POST(request: Request): Promise<Response> {
  if (!authorized(request)) return json({ error: 'Spatial job API is not authorized.' }, 401);
  const pool = getSpatialPool();
  if (!pool) return json({ error: 'PostGIS is not configured. Set DATABASE_URL and run database/migrations/001_spatial_research.sql.' }, 503);
  const declaredLength = Number(request.headers.get('content-length') ?? 0);
  if (declaredLength > 2 * 1024 * 1024) return json({ error: 'Spatial job payload exceeds the 2 MB limit.' }, 413);
  let body: unknown;
  try {
    const raw = await request.text();
    if (new TextEncoder().encode(raw).byteLength > 2 * 1024 * 1024) return json({ error: 'Spatial job payload exceeds the 2 MB limit.' }, 413);
    body = JSON.parse(raw);
  } catch { return json({ error: 'Request body must be valid JSON.' }, 400); }
  if (!body || typeof body !== 'object') return json({ error: 'A spatial job request is required.' }, 400);
  const input = body as Record<string, unknown>;
  if (input.kind !== 'geometry-summary' || !validPolygonGeometry(input.geometry)) {
    return json({ error: 'Only valid Polygon or MultiPolygon geometry-summary jobs are supported.' }, 400);
  }
  const name = typeof input.name === 'string' ? input.name.trim().slice(0, 120) : 'Untitled spatial study';
  try {
    const inserted = await pool.query(
      'INSERT INTO nexus_spatial_jobs (job_type, payload, status) VALUES ($1, $2::jsonb, $3) RETURNING id, status, created_at',
      ['geometry-summary', JSON.stringify({ name, geometry: input.geometry }), 'queued'],
    );
    return json({ job: inserted.rows[0], statusUrl: '/api/spatial/jobs?id=' + inserted.rows[0].id }, 202);
  } catch (error) {
    return json({ error: 'Could not enqueue the spatial job.', detail: error instanceof Error ? error.message : 'database error' }, 503);
  }
}

export async function GET(request: Request): Promise<Response> {
  if (!authorized(request)) return json({ error: 'Spatial job API is not authorized.' }, 401);
  const pool = getSpatialPool();
  if (!pool) return json({ error: 'PostGIS is not configured.' }, 503);
  const id = new URL(request.url).searchParams.get('id');
  if (!id || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id)) {
    return json({ error: 'Provide a valid job UUID.' }, 400);
  }
  try {
    const result = await pool.query(
      'SELECT j.id, j.job_type, j.status, j.attempts, j.created_at, j.started_at, j.finished_at, j.error, r.result FROM nexus_spatial_jobs j LEFT JOIN nexus_spatial_job_results r ON r.job_id = j.id WHERE j.id = $1',
      [id],
    );
    if (!result.rowCount) return json({ error: 'Spatial job was not found.' }, 404);
    return json({ job: result.rows[0] });
  } catch (error) {
    return json({ error: 'Could not read spatial job status.', detail: error instanceof Error ? error.message : 'database error' }, 503);
  }
}
