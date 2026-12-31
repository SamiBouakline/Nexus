-- NEXUS spatial infrastructure / migration 001
-- Apply with a database role that can install PostGIS and create application tables.
CREATE EXTENSION IF NOT EXISTS postgis;
CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS nexus_spatial_datasets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL,
  dataset_name text NOT NULL CHECK (length(dataset_name) BETWEEN 1 AND 160),
  source_name text NOT NULL,
  source_url text NOT NULL,
  licence text NOT NULL,
  as_of_date date,
  retrieved_at timestamptz NOT NULL DEFAULT now(),
  content_sha256 char(64),
  geom geometry(Geometry, 4326) NOT NULL,
  properties jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (content_sha256 IS NULL OR content_sha256 ~ '^[0-9a-f]{64}$')
);

CREATE INDEX IF NOT EXISTS nexus_spatial_datasets_workspace_idx
  ON nexus_spatial_datasets (workspace_id, created_at DESC);
CREATE INDEX IF NOT EXISTS nexus_spatial_datasets_geom_gix
  ON nexus_spatial_datasets USING GIST (geom);

CREATE TABLE IF NOT EXISTS nexus_spatial_jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  job_type text NOT NULL CHECK (job_type IN ('geometry-summary')),
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'running', 'succeeded', 'failed')),
  payload jsonb NOT NULL,
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 5),
  error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  started_at timestamptz,
  finished_at timestamptz,
  lease_expires_at timestamptz
);

CREATE INDEX IF NOT EXISTS nexus_spatial_jobs_queue_idx
  ON nexus_spatial_jobs (status, created_at, lease_expires_at)
  WHERE status IN ('queued', 'running');

CREATE TABLE IF NOT EXISTS nexus_spatial_job_results (
  job_id uuid PRIMARY KEY REFERENCES nexus_spatial_jobs(id) ON DELETE CASCADE,
  result jsonb NOT NULL,
  completed_at timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE nexus_spatial_datasets IS
  'Versioned, source-attributed spatial inputs in EPSG:4326; use GiST index for spatial predicates.';
COMMENT ON TABLE nexus_spatial_jobs IS
  'Durable job queue claimed atomically with FOR UPDATE SKIP LOCKED by the protected worker endpoint.';
