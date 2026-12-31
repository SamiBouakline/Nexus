import { Pool } from 'pg';

const env = (globalThis as typeof globalThis & {
  process?: { env?: Record<string, string | undefined> };
}).process?.env ?? {};

type PoolGlobal = typeof globalThis & { __nexusSpatialPool?: Pool };

/** Reuse a small connection pool across warm Vercel Node.js function instances. */
export function getSpatialPool(): Pool | null {
  if (!env.DATABASE_URL?.trim()) return null;
  const root = globalThis as PoolGlobal;
  if (!root.__nexusSpatialPool) {
    root.__nexusSpatialPool = new Pool({
      connectionString: env.DATABASE_URL,
      max: 3,
      idleTimeoutMillis: 10_000,
      connectionTimeoutMillis: 5_000,
      statement_timeout: 20_000,
      application_name: 'nexus-spatial-research',
    });
  }
  return root.__nexusSpatialPool;
}
