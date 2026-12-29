import { databasePool, hasBearerToken, jsonResponse } from '../_lib/database';

export const config = { maxDuration: 15 };

const JOB_TYPES = new Set(['spatial_import', 'benchmark', 'network_analysis', 'environmental_aggregation']);

export async function GET(request: Request): Promise<Response> {
  if (!hasBearerToken(request, 'NEXUS_RESEARCH_API_TOKEN')) return jsonResponse({ error: 'Research API authentication is not configured or the token is invalid.' }, 401);
  try {
    const id = new URL(request.url).searchParams.get('id');
    const pool = databasePool();
    if (id) {
      const result = await pool.query(
        'SELECT id, job_type, status, created_at, started_at, finished_at, attempts, error, result FROM nexus_research_jobs WHERE id = $1::uuid',
        [id],
      );
      if (!result.rowCount) return jsonResponse({ error: 'Research job was not found.' }, 404);
      return jsonResponse({ job: result.rows[0] });
    }
    const result = await pool.query(
      'SELECT id, job_type, status, created_at, started_at, finished_at, attempts, error FROM nexus_research_jobs ORDER BY created_at DESC LIMIT 50',
    );
    return jsonResponse({ jobs: result.rows });
  } catch (cause) {
    return jsonResponse({ error: cause instanceof Error ? cause.message : 'Could not read research jobs.' }, 503);
  }
}

export async function POST(request: Request): Promise<Response> {
  if (!hasBearerToken(request, 'NEXUS_RESEARCH_API_TOKEN')) return jsonResponse({ error: 'Research API authentication is not configured or the token is invalid.' }, 401);
  const contentLength = Number(request.headers.get('content-length') ?? 0);
  if (contentLength > 2 * 1024 * 1024) return jsonResponse({ error: 'Research job payload exceeds the 2 MB limit.' }, 413);
  try {
    const body = await request.json() as { jobType?: string; payload?: unknown; idempotencyKey?: string };
    if (!body || typeof body.jobType !== 'string' || !JOB_TYPES.has(body.jobType)) {
      return jsonResponse({ error: 'jobType must be one of: ' + [...JOB_TYPES].join(', ') + '.' }, 400);
    }
    if (!body.payload || typeof body.payload !== 'object' || Array.isArray(body.payload)) {
      return jsonResponse({ error: 'A JSON object payload is required.' }, 400);
    }
    const payloadText = JSON.stringify(body.payload);
    if (new TextEncoder().encode(payloadText).byteLength > 2 * 1024 * 1024) {
      return jsonResponse({ error: 'Research job payload exceeds the 2 MB limit.' }, 413);
    }
    const idempotencyKey = typeof body.idempotencyKey === 'string' && /^[a-zA-Z0-9._:-]{8,120}$/.test(body.idempotencyKey)
      ? body.idempotencyKey : null;
    const pool = databasePool();
    const result = await pool.query(
      `INSERT INTO nexus_research_jobs (job_type, payload, idempotency_key)
       VALUES ($1, $2::jsonb, $3)
       ON CONFLICT (idempotency_key) WHERE idempotency_key IS NOT NULL
       DO UPDATE SET idempotency_key = EXCLUDED.idempotency_key
       RETURNING id, job_type, status, created_at`,
      [body.jobType, payloadText, idempotencyKey],
    );
    return jsonResponse({ job: result.rows[0] }, 202);
  } catch (cause) {
    return jsonResponse({ error: cause instanceof Error ? cause.message : 'Could not enqueue research job.' }, 503);
  }
}
