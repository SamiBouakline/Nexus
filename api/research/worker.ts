import { randomUUID } from 'node:crypto';
import { databasePool, hasBearerToken, jsonResponse } from '../_lib/database';

export const config = { maxDuration: 15 };

/** Claims exactly one queued task using SKIP LOCKED; a separate worker performs the expensive computation. */
export async function POST(request: Request): Promise<Response> {
  if (!hasBearerToken(request, 'NEXUS_JOB_WORKER_TOKEN')) return jsonResponse({ error: 'Worker authentication is not configured or the token is invalid.' }, 401);
  try {
    const pool = databasePool();
    const lockToken = randomUUID();
    const result = await pool.query(
      `WITH candidate AS (
         SELECT id FROM nexus_research_jobs
         WHERE status = 'queued' AND available_at <= now()
         ORDER BY priority DESC, created_at ASC
         FOR UPDATE SKIP LOCKED LIMIT 1
       )
       UPDATE nexus_research_jobs AS job
       SET status = 'running', started_at = COALESCE(job.started_at, now()),
           claimed_at = now(), lock_expires_at = now() + interval '5 minutes',
           lock_token = $1, attempts = job.attempts + 1, updated_at = now()
       FROM candidate
       WHERE job.id = candidate.id
       RETURNING job.id, job.job_type, job.payload, job.attempts, job.lock_token, job.lock_expires_at`,
      [lockToken],
    );
    if (!result.rowCount) return jsonResponse({ job: null, message: 'Queue is empty.' });
    return jsonResponse({ job: result.rows[0] });
  } catch (cause) {
    return jsonResponse({ error: cause instanceof Error ? cause.message : 'Could not claim a research task.' }, 503);
  }
}
