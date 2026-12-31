# NEXUS — Fieldnotes from a living city

[![Quality gates](https://github.com/SamiBouakline/Nexus/actions/workflows/ci.yml/badge.svg)](https://github.com/SamiBouakline/Nexus/actions/workflows/ci.yml)

**A city is a system. Change one thing.** NEXUS is an urban systems research workbench combining a deterministic policy sandbox with public geographic data, heterogeneous mobility agents, environmental morphology indicators, reproducible experiments, and local-first project workspaces.

> **Model boundary:** Meridian remains a synthetic city simulation. OpenStreetMap geometry is real mapped data, but it does not calibrate the synthetic population or indicator equations. Environmental indicators are morphology-derived proxies, and experiments are not calibrated real-world forecasts.

## Architecture and methodology

The implementation is documented in [the architecture guide](docs/ARCHITECTURE.md), with separate references for the [model](docs/MODEL.md), [research protocol](docs/RESEARCH_PROTOCOL.md), and [data ingestion](docs/DATA_INGESTION.md).

## Research capabilities

- **Resilient real geographic ingestion.** Search a city or neighbourhood through a same-origin Vercel geocoding endpoint, then import nearby OSM street ways, building footprints, green-space polygons and amenity points through a validated Overpass gateway. The gateway has provider failover, bounded timeouts, CDN/browser caching, structured errors and configurable upstream endpoints. Map the geometry and export a GeoJSON extract.
- **Street-network routing.** Convert shared OSM road geometry into a directed weighted graph. Select two locations on the map and calculate routes with walking-oriented, driving-oriented or balanced weighting using Dijkstra's algorithm. Routes are geometry-based, not live ETAs.
- **Heterogeneous agents.** Each synthetic trip receives a deterministic traveller profile (commuter, care, visitor or delivery), with different car preference, transit affinity, walk tolerance, cost sensitivity, schedule flexibility and accessibility-related needs. Policy utility changes influence mode choice.
- **Spatial environmental systems.** Derive green/building coverage, street density and amenity density from mapped geometry. Select street-level heat, noise, walkability, canopy-support, air-quality and runoff-pressure layers, then compare a no-new-policy reference with the active policy path. Spatial indices are allocated per mapped street way using road hierarchy and proximity to OSM green, building and amenity features; they are illustrative proxies, not sensor measurements or mapped construction.
- **Synthetic and real-network experiments.** Keep Meridian as a controlled sandbox, or run replicated trip experiments directly on an imported OpenStreetMap street graph. Network studies use heterogeneous travellers, directed mode-specific Dijkstra routing, aggregate route-overlap congestion penalties, matched policy portfolios, four spatial origin zones, sensitivity sweeps, and JSON / Markdown / CSV research exports.
- **Independent evidence checks.** Import facility inventories as CSV, GeoJSON, or zipped Shapefile archives. Point, multipoint, polygon and multipolygon references are supported in WGS84. The validation lab includes a one-click, study-boundary-clipped import of the City of Toronto Parks and Recreation Facilities layer when the active study area intersects Toronto, plus manual links to municipal park polygon data. Reference records remain separate from OSM observations. Inventory matching is category-aware and one-to-one; polygon comparisons use containment and boundary distance, not polygon IoU.
- **Scheduled transit ingestion and routing.** Import a public GTFS Schedule ZIP, verify ZIP entry checksums, validate agency/route/stop/trip/time/calendar references, fingerprint the source archive, inspect route shapes and stop coverage, and find earliest-arrival journeys with a Connection Scan Algorithm. The planner honours weekly calendars, date exceptions, pickup/drop-off restrictions and extended service-day times; it reports unexpanded frequency trips and transfer-rule limitations rather than silently approximating them. Static schedules are not live service.
- **Observed-access validation.** Compare independent observed walking-time samples against modelled network access, with MAE, RMSE, bias, median absolute error and correlation. Reports retain source URL, as-of date, licence, file and import metadata.
- **Reproducible demand and uncertainty.** Network experiments can sample trips uniformly or weight origins and destinations using a 250 m OSM building-and-amenity activity proxy. The proxy is explicitly not population or observed trip demand. Reports fingerprint nodes, edges and mapped features; store seeds and model settings; and include replicate-level summaries and Student-t 95% intervals for model means and paired differences.
- **Portable research workspaces.** Save and restore named projects in browser IndexedDB, or export/import a versioned .nexus.json package containing the simulation state, imported map and experiment output. Packages include a SHA-256 integrity checksum. Cloud accounts and multi-user collaboration are not provisioned.

## Engineering

- React 18 + TypeScript + Vite 6
- HTML Canvas 2D synthetic city atlas and SVG renderer for imported OSM geometry and policy-responsive street overlays
- Same-origin Vercel API routes for geocoding and Overpass data, with provider failover and cache-aware responses
- Deterministic seeded simulation and immutable state transitions
- Heterogeneous agent mode-choice utility model
- OpenStreetMap Nominatim + Overpass public endpoints
- GeoJSON and zipped Shapefile reference-data ingestion (shpjs), with CRS and size validation
- City of Toronto ArcGIS FeatureServer adapter for independent parks/recreation reference inventory
- Category-aware maximum-cardinality one-to-one inventory matching and polygon containment/boundary-distance validation
- Versioned workspace package exchange with SHA-256 integrity checking
- Local directed graph and weighted Dijkstra routing
- Geometry-derived environmental proxy model with visible methodology notes
- GTFS ZIP ingestion and scheduled connection-scan routing in a dedicated Web Worker
- Web Worker experiment runner and IndexedDB project persistence
- Vitest regression tests and GitHub Actions typecheck/test/build quality gate
- Vercel static deployment configuration; no application secrets required

## Run locally

Requires Node.js 22.x and npm.

~~~bash
npm install
npm run dev
~~~

## Quality checks

~~~bash
npm test
npm run build
~~~

The build performs strict TypeScript checking before Vite creates the production bundle in dist/. GitHub Actions runs both checks on pushes and pull requests to main.

## Data and attribution

Geographic extracts are requested only after the user starts a search. NEXUS displays OpenStreetMap attribution and links to its copyright information. Public map services may throttle requests or be unavailable; caching and failover improve resilience but do not provide an availability guarantee. The public Nominatim service is subject to an absolute maximum of one request per second per application and requires an identifying User-Agent/Referer. Keep geocoding user-triggered and cached, and configure a suitable alternate provider if NEXUS usage grows. Respect the OpenStreetMap copyright, ODbL attribution requirements, Nominatim usage policy and Overpass service guidance.

## Deployment

Import SamiBouakline/Nexus into Vercel. The included vercel.json configures npm run build and the dist output directory. The browser-only research workflow needs no credentials. Optional server-side transit and spatial services require environment variables documented in `.env.example` and `database/README.md`.


## New research integrations

- **Transit:** GTFS Schedule frequencies and feed-specific transfer rules (types 0–3) are parsed into the connection-scan planner. The optional GTFS-Realtime proxy accepts trip updates, vehicle positions and service alerts from server-configured HTTPS endpoints. Fresh matching trip updates adjust schedule connections and cancelled trips are removed from the search. Vehicle positions and alerts are currently informational; they do not change route choice.
- **Walking:** selected GTFS stops are snapped to the nearest node incident to a pedestrian-eligible OSM edge. This is a straight-line station-to-network proximity diagnostic, not a full station pathway, entrance, transfer-footpath or door-to-door route.
- **Environment:** the same-origin Open-Meteo adapter retrieves current modelled 2 m temperature, apparent temperature and CAMS air-quality fields at the active study-area centre. A Toronto-only adapter counts City of Toronto treed-area polygons and LiDAR/aerial-derived tree-point features intersecting the study envelope. Independent point observations, including municipal canopy and land-surface-temperature records, can also be imported with source, licence, timestamp and evidence-basis metadata.
- **Empirical benchmarks:** the benchmark workbench imports matched predicted/observed travel-time CSV records for multiple cities, computes MAE, RMSE, signed bias and deterministic bootstrap intervals, and compares repeat runs.
- **Reproducibility:** reports retain source vintages, model/dataset versions, seeds, fingerprints and a SHA-256 provenance manifest. See `docs/RESEARCH_PROTOCOL.md`.
- **Spatial backend:** an opt-in PostGIS migration, authenticated job API and queue worker are included. The current deployment does not have a provisioned database or scheduler; browser IndexedDB remains the active workspace store until those services are configured. The job queue has expiring worker leases so abandoned jobs can be retried.

## Optional server configuration

Copy the variable names in `.env.example` into the Vercel project environment settings as needed. Never use a `VITE_` prefix for database credentials or provider API keys. Follow `database/README.md` before enabling PostGIS endpoints. Open-Meteo public endpoints are used by default for weather and air-quality model products.

## Boundaries

The synthetic Meridian engine is still a sandbox model. Its grid, initial population, business dynamics, policy response coefficients and indicators are not calibrated to a real city. OpenStreetMap routes do not contain live congestion or complete transit schedules. GTFS-Realtime support depends on agency feeds configured on the server and matched trip IDs. Environmental morphology scores remain comparative proxies, not measured outcomes. The new weather and CAMS fields are model outputs; the observation importer preserves separately sourced instrument/satellite observations and does not silently blend them into morphology scores. The street overlays use per-way distance-weighted allocation and illustrative policy coefficients; the dashed candidate corridors are not proposed engineering designs or proof of a planned intervention. Network experiments use real mapped street geometry, but synthetic travellers are sampled using either a uniform baseline or an OSM building/amenity activity proxy. The proxy is not a population, employment or observed-trip model. Policy portfolios perturb assumed mode-choice utilities; they do not physically rebuild streets or simulate parcel-level land-use change. Route-overlap, travel speeds and behaviour are simplified assumptions; the transit mode in the synthetic scenario model still does not use actual transit routes or schedules; the separate GTFS planner handles timetable analysis. Student-t intervals describe variability across the selected synthetic replicates, not uncertainty about a real city's outcomes. Inventory agreement is conditional on the supplied reference source and geometry rules; polygon checks are point-containment/boundary-distance tests, not area-overlap metrics. Observed walking-time validation requires independent measured observations. Workspace storage is browser-local; package export/import supports manual cross-device transfer, but cloud accounts and collaboration are not configured.

See docs/MODEL.md for model equations and assumptions, docs/RESEARCH_PROTOCOL.md for the real-network experimental design, and docs/ARCHITECTURE.md for system boundaries.
