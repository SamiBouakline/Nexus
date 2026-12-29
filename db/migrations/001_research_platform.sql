-- NEXUS spatial / research infrastructure
-- Apply to a dedicated PostgreSQL database with PostGIS installed.
CREATE EXTENSION IF NOT EXISTS postgis;
CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS nexus_datasets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  dataset_key text NOT NULL,
  source_name text NOT NULL,
  source_url text,
  licence text,
  source_as_of timestamptz,
  imported_at timestamptz NOT NULL DEFAULT now(),
  sha256 char(64) NOT NULL,
  schema_version text NOT NULL,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  UNIQUE (dataset_key, sha256)
);

CREATE TABLE IF NOT EXISTS nexus_geo_features (
  id bigserial PRIMARY KEY,
  dataset_id uuid NOT NULL REFERENCES nexus_datasets(id) ON DELETE CASCADE,
  source_feature_id text NOT NULL,
  feature_type text NOT NULL,
  properties jsonb NOT NULL DEFAULT '{}'::jsonb,
  geom geometry(Geometry, 4326) NOT NULL,
  UNIQUE (dataset_id, source_feature_id)
);
CREATE INDEX IF NOT EXISTS nexus_geo_features_geom_gix ON nexus_geo_features USING GIST (geom);
CREATE INDEX IF NOT EXISTS nexus_geo_features_dataset_type_idx ON nexus_geo_features (dataset_id, feature_type);

CREATE TABLE IF NOT EXISTS nexus_environment_samples (
  id bigserial PRIMARY KEY,
  dataset_id uuid REFERENCES nexus_datasets(id) ON DELETE SET NULL,
  metric text NOT NULL,
  value double precision NOT NULL,
  unit text NOT NULL,
  observed_at timestamptz,
  station_id text,
  quality_flag text,
  location geometry(Point, 4326) NOT NULL,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX IF NOT EXISTS nexus_environment_samples_location_gix ON nexus_environment_samples USING GIST (location);
CREATE INDEX IF NOT EXISTS nexus_environment_samples_metric_time_idx ON nexus_environment_samples (metric, observed_at);

CREATE TABLE IF NOT EXISTS nexus_research_jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  job_type text NOT NULL CHECK (job_type IN ('spatial_import','benchmark','network_analysis','environmental_aggregation')),
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','running','succeeded','failed','cancelled')),
  priority integer NOT NULL DEFAULT 0,
  payload jsonb NOT NULL,
  result jsonb,
  error text,
  idempotency_key text UNIQUE,
  attempts integer NOT NULL DEFAULT 0,
  available_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  started_at timestamptz,
  claimed_at timestamptz,
  lock_expires_at timestamptz,
  lock_token uuid,
  finished_at timestamptz
);
CREATE INDEX IF NOT EXISTS nexus_research_jobs_claim_idx
  ON nexus_research_jobs (priority DESC, created_at ASC)
  WHERE status = 'queued';
CREATE INDEX IF NOT EXISTS nexus_research_jobs_status_idx
  ON nexus_research_jobs (status, created_at DESC);

CREATE TABLE IF NOT EXISTS nexus_research_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  created_at timestamptz NOT NULL DEFAULT now(),
  model_version text NOT NULL,
  study_area text NOT NULL,
  study_fingerprint char(64) NOT NULL,
  configuration_fingerprint char(64) NOT NULL,
  manifest jsonb NOT NULL,
  result_summary jsonb NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX IF NOT EXISTS nexus_research_runs_study_idx
  ON nexus_research_runs (study_fingerprint, created_at DESC);

-- Representative indexed query:
-- SELECT source_feature_id, properties
-- FROM nexus_geo_features
-- WHERE dataset_id = $1
--   AND ST_Intersects(geom, ST_MakeEnvelope($2,$3,$4,$5,4326));
-- PostGIS spatial predicates use bounding-box index filtering where applicable.
