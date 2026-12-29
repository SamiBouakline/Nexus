import { Pool } from 'pg';

type EnvLike = typeof globalThis & { process?: { env?: Record<string, string | undefined> } };
const env = (globalThis as EnvLike).process?.env ?? {};
let pool: Pool | null = null;

export function databasePool(): Pool {
  const connectionString = env.DATABASE_URL?.trim();
  if (!connectionString) throw new Error('Spatial database is not configured. Set DATABASE_URL after provisioning PostgreSQL with PostGIS.');
  if (!pool) {
    pool = new Pool({
      connectionString,
      max: 2,
      idleTimeoutMillis: 10_000,
      connectionTimeoutMillis: 8_000,
      ssl: connectionString.includes('localhost') ? undefined : { rejectUnauthorized: true },
    });
  }
  return pool;
}

export function hasBearerToken(request: Request, variable: string): boolean {
  const expected = env[variable]?.trim();
  if (!expected) return false;
  return request.headers.get('authorization') === 'Bearer ' + expected;
}

export function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' },
  });
}
