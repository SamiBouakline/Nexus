# NEXUS spatial backend

The production application remains usable without this service. The PostGIS backend is opt-in and server-only; database credentials and worker tokens must never use a `VITE_` prefix or be shipped to the browser.

## Provisioning

1. Provision a PostgreSQL database with PostGIS enabled.
2. Apply `migrations/001_spatial_research.sql` using a migration/admin role.
3. Configure the Vercel project environment variables:
   - `DATABASE_URL`: server-side PostgreSQL connection string.
   - `NEXUS_SPATIAL_API_TOKEN`: high-entropy token for the private job submission/status API.
   - `NEXUS_SPATIAL_WORKER_TOKEN`: a separate high-entropy token for the worker endpoint.
4. Redeploy the project after adding the variables.
5. Trigger `POST /api/spatial/worker` from a protected scheduler using `Authorization: Bearer <worker-token>`. The current repository does not configure a scheduler; queued work remains queued until a worker invocation occurs.

## Job protocol

Submit `POST /api/spatial/jobs` with the API token and JSON:
```json
{
  "kind": "geometry-summary",
  "name": "Downtown study boundary",
  "geometry": {
    "type": "Polygon",
    "coordinates": [[[ -79.4, 43.6 ], [ -79.3, 43.6 ], [ -79.3, 43.7 ], [ -79.4, 43.6 ]]]
  }
}
```

The API accepts only Polygon/MultiPolygon GeoJSON, limits payloads to 2 MB and validates coordinate ranges and vertex counts before enqueueing. Poll the returned status URL with the API token. The worker claims one job atomically with `FOR UPDATE SKIP LOCKED`, repairs geometry with PostGIS, computes geodesic area/perimeter and returns centroid/envelope summaries. Running jobs receive a 60-second lease; a later worker can reclaim an expired lease. Failed jobs are retried up to five times.

## Operational boundaries

- The API token is a deployment-level service credential, not user identity or multi-tenant authorization. Do not embed it in the client. A production multi-user deployment still needs an identity provider, per-workspace authorization and row-level security.
- The worker is an invocation endpoint, not a permanently running process. Configure an authenticated scheduler before relying on asynchronous processing.
- The initial migration establishes storage and job primitives. It does not automatically migrate browser IndexedDB workspaces or bulk-ingest city data.
- Use TLS and a managed database connection string. Restrict database network ingress to the application runtime, rotate tokens, and back up the database.
