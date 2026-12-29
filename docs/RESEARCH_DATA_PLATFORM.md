# NEXUS research data platform

## What runs without infrastructure credentials

- **Weather context:** the Vercel API route `/api/environment/observations` retrieves Open-Meteo weather model output and CAMS air-quality model output for the imported OSM study-area centroid. Responses are timestamped and preserve provider grid coordinates and units. It is not a street sensor API.
- **Independent environmental measurements:** CSV import accepts georeferenced point samples with `metric,value,unit,latitude,longitude` and optional `observed_at,station_id,quality_flag`. This supports municipal or scientific surface-temperature, canopy-cover, pollution and weather sample extracts. NEXUS preserves rows and computes study-bounds summaries; it does not certify source quality or raster classification.
- **Toronto treed-area geometry:** `/api/environment/toronto-canopy` queries the City's Topographic Mapping – Treed Area polygon service, clips features to the study bounds and returns a geodesic footprint-area estimate. The data portal lists a source refresh date of 18 October 2019. This is a dated historic footprint, not current canopy cover; its fraction uses the rectangular study bounds, not a cadastral or population-weighted denominator.
- **City benchmarking:** the workbench can compare the imported OSM facilities to the independent City of Toronto Parks and Recreation Facilities inventory when the study bounds intersect Toronto. It also accepts independently measured walking-time observations and paired observed/modelled transport-time samples.
- **Run manifests:** checkpoint manifests fingerprint study geometry/tags, static GTFS source hash and model configuration. They include source metadata, algorithm versions, inputs and output summaries. A local browser ledger retains up to 30 entries; export manifests to preserve them.

## Important environmental distinctions

The Open-Meteo Forecast API combines national weather-service numerical models. The Open-Meteo Air Quality API provides CAMS gridded atmospheric-composition model output; its documented nominal resolutions are approximately 11 km over Europe and 45 km globally. Neither should be represented as a street-level observation. Current weather products are not a measured urban heat-island surface.

There is no single globally consistent, current, open tree-canopy inventory. NEXUS includes a Toronto historical treed-area polygon adapter when the study area intersects its coverage; for current canopy and land-surface-temperature work, import georeferenced municipal / scientific CSV extracts. Retain the original raster, conversion recipe, coordinate reference system, source date and licence outside the point-sample summary. For Toronto, the City publishes a street-tree inventory; it covers primarily City-owned road-allowance trees and is not a complete canopy-area measure or a census of all private and natural-area trees. See [Toronto Street Tree Data](https://open.toronto.ca/dataset/street-tree-data/) and [Topographic Mapping – Treed Area](https://open.toronto.ca/dataset/topographic-mapping-treed-area/).

## Repeatable benchmark protocol

Every benchmark should record: city and exact study boundary; source provider, dataset identifier, licence and as-of date; coordinate reference system; feature definition; sampling design; excluded records; matching tolerance; software/model version; and a stable source-file hash.

The benchmark suite exposes three result families:

1. **Facility inventory:** category-aware one-to-one matching with precision, recall and F1. These are agreement measures conditional on the chosen reference inventory and category taxonomy.
2. **Observed walking times:** comparison with the accessibility grid, including MAE, RMSE, mean bias and correlation. The existing grid-sample matching can reuse a cell and is not a trip-route-level validation.
3. **Observed transport times:** paired `observed_minutes` and `model_minutes` records with MAE, RMSE and mean bias. NEXUS validates numeric structure but cannot independently authenticate trips, time windows or measurement protocols.

A city-to-city score is not valid until geometry coverage, definitions, date windows, trip periods, units and sampling are harmonised. A benchmark report records the metadata and limitations rather than hiding them behind a single score.

## PostGIS and server-side job queue

Apply `db/migrations/001_research_platform.sql` to a PostgreSQL database with PostGIS. It creates:
- versioned source dataset records with content hashes;
- WGS84 feature geometries and GiST spatial indexes;
- environmental point samples and metric/time indexes;
- a job queue with idempotency keys and claim indexes;
- a research-run table for immutable manifests.

The API routes `/api/research/jobs`, `/api/research/worker` and `/api/research/complete` are intentionally gated. Configure `DATABASE_URL`, `NEXUS_RESEARCH_API_TOKEN` and `NEXUS_JOB_WORKER_TOKEN` as server-only Vercel environment variables. Never use `VITE_*` for these secrets. Run the SQL migration before enabling the endpoints.

The worker route atomically leases one task using PostgreSQL `FOR UPDATE SKIP LOCKED`; an external worker performs the potentially expensive GIS / benchmark computation and posts the result using its lease token. This is a queue contract and PostGIS schema foundation. It does not mean a hosted database, queue runner or scheduled worker is provisioned in the current Vercel project.

Use PostGIS `ST_Intersects` / `ST_DWithin` with GiST indexes for study-area clipping and spatial joins. Preserve the browser implementation as a small-area fallback and keep the same benchmark fixtures for parity tests before migrating a calculation server-side.

## GTFS-Realtime

The GTFS parser expands `frequencies.txt` into bounded departure runs. `exact_times=1` is treated as a clock-time schedule; `exact_times=0` produces representative headway anchors and is labelled approximate, not a guaranteed published departure list. `transfers.txt` types 0–3 are evaluated with stop and optional route/trip qualifiers; types 4–5 (in-seat transfer semantics) are not yet supported. OSM access/egress can connect selected map endpoints through the directed pedestrian network to nearby GTFS platforms. The final platform snap is still a straight-line connector and does not model indoor station pathways or every crossing/barrier.
 
The `/api/transit/realtime` endpoint reads a server-configured HTTPS protobuf feed, decodes GTFS-Realtime trip updates, vehicle positions and service alerts, and never exposes the upstream credential to browser JavaScript. It is configured with:
- `NEXUS_GTFS_RT_FEED_URL` (required HTTPS URL),
- `NEXUS_GTFS_RT_API_KEY` (optional),
- `NEXUS_GTFS_RT_AUTH_HEADER` (optional; defaults to `x-api-key`).

The UI polls at 30-second intervals, reports provider header age and matches trip-update identifiers against the imported static schedule. At this stage the live feed is an operational monitor; delay propagation, cancellations, additional trips and detour geometry are not yet injected into the Connection Scan Algorithm. Unmatched trip identifiers are not treated as on-time services. GTFS-Realtime feeds must be interpreted together with a compatible static GTFS feed.

## Deployment prerequisites

Optional server-side capabilities require provider and infrastructure setup. The browser-first atlas remains available when those services are not configured; endpoints return explicit configuration errors instead of synthetic data.
