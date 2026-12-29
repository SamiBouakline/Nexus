import { databasePool, hasBearerToken, jsonResponse } from '../_lib/database';

export const config = { maxDuration: 15 };

export async function POST(request: Request): Promise<Response> {
  if (!hasBearerToken(request, 'NEXUS_JOB_WORKER_TOKEN')) return jsonResponse({ error: 'Worker authentication is not configured or the token is invalid.' }, 401);
  const contentLength = Number(request.headers.get('content-length') ?? 0);
  if (contentLength > 5 * 1024 * 1024) return jsonResponse({ error: 'Job result exceeds the 5 MB limit.' }, 413);
  try {
    const body = await request.json() as { id?: string; lockToken?: string; status?: string; result?: unknown; error?: string };
    if (!body.id || !body.lockToken || !['succeeded', 'failed'].includes(body.status ?? '')) {
      return jsonResponse({ error: 'id, lockToken and a succeeded/failed status are required.' }, 400);
    }
    const serialized = JSON.stringify(body.result ?? null);
    if (new TextEncoder().encode(serialized).byteLength > 5 * 1024 * 1024) return jsonResponse({ error: 'Job result exceeds the 5 MB limit.' }, 413);
    const pool = databasePool();
    const result = await pool.query(
      `UPDATE nexus_research_jobs
       SET status = $3, result = $4::jsonb, error = $5, finished_at = now(),
           updated_at = now(), lock_token = NULL, lock_expires_at = NULL
       WHERE id = $1::uuid AND lock_token = $2 AND status = 'running'
       RETURNING id, status, finished_at`,
      [body.id, body.lockToken, body.status, serialized,
        body.status === 'failed' ? String(body.error ?? 'Worker reported failure').slice(0, 2_000) : null],
    );
    if (!result.rowCount) return jsonResponse({ error: 'Job lease is invalid, expired or already completed.' }, 409);
    return jsonResponse({ job: result.rows[0] });
  } catch (cause) {
    return jsonResponse({ error: cause instanceof Error ? cause.message : 'Could not complete research task.' }, 503);
  }
}
