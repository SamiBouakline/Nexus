# NEXUS — Fieldnotes from a living city

**A city is a system. Change one thing.** NEXUS is an urban systems research workbench combining a deterministic policy sandbox with public geographic data, heterogeneous mobility agents, environmental morphology indicators, reproducible experiments, and local-first project workspaces.

> **Model boundary:** Meridian remains a synthetic city simulation. OpenStreetMap geometry is real mapped data, but it does not calibrate the synthetic population or indicator equations. Environmental indicators are morphology-derived proxies, and experiments are not calibrated real-world forecasts.

## Research capabilities

- **Resilient real geographic ingestion.** Search a city or neighbourhood through a same-origin Vercel geocoding endpoint, then import nearby OSM street ways, building footprints, green-space polygons and amenity points through a validated Overpass gateway. The gateway has provider failover, bounded timeouts, CDN/browser caching, structured errors and configurable upstream endpoints. Map the geometry and export a GeoJSON extract.
- **Street-network routing.** Convert shared OSM road geometry into a directed weighted graph. Select two locations on the map and calculate routes with walking-oriented, driving-oriented or balanced weighting using Dijkstra's algorithm. Routes are geometry-based, not live ETAs.
- **Heterogeneous agents.** Each synthetic trip receives a deterministic traveller profile (commuter, care, visitor or delivery), with different car preference, transit affinity, walk tolerance, cost sensitivity, schedule flexibility and accessibility-related needs. Policy utility changes influence mode choice.
- **Spatial environmental systems.** Derive green/building coverage, street density and amenity density from mapped geometry. Select street-level heat, noise, walkability, canopy-support, air-quality and runoff-pressure layers, then compare a no-new-policy reference with the active policy path. Spatial indices are allocated per mapped street way using road hierarchy and proximity to OSM green, building and amenity features; they are illustrative proxies, not sensor measurements or mapped construction.
- **Synthetic and real-network experiments.** Keep Meridian as a controlled sandbox, or run replicated trip experiments directly on an imported OpenStreetMap street graph. Network studies use heterogeneous travellers, directed mode-specific Dijkstra routing, aggregate route-overlap congestion penalties, matched policy portfolios, four spatial origin zones, sensitivity sweeps, and JSON / Markdown / CSV research exports.
- **Local research workspaces.** Save and restore named projects containing simulation state, imported city geometry and experiment results in browser IndexedDB. Projects persist in the same browser profile and can be deleted.

## Engineering

- React 18 + TypeScript + Vite 6
- HTML Canvas 2D synthetic city atlas and SVG renderer for imported OSM geometry and policy-responsive street overlays
- Same-origin Vercel API routes for geocoding and Overpass data, with provider failover and cache-aware responses
- Deterministic seeded simulation and immutable state transitions
- Heterogeneous agent mode-choice utility model
- OpenStreetMap Nominatim + Overpass public endpoints
- Local directed graph and weighted Dijkstra routing
- Geometry-derived environmental proxy model with visible methodology notes
- Web Worker experiment runner and IndexedDB project persistence
- Vitest regression tests and GitHub Actions typecheck/test/build quality gate
- Vercel static deployment configuration; no application secrets required

## Run locally

Requires Node.js 20.19+ or 22.12+ and npm.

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

Import SamiBouakline/Nexus into Vercel. The included vercel.json configures npm run build and the dist output directory. No environment variables are required.

## Boundaries

The synthetic Meridian engine is still a sandbox model. Its grid, initial population, business dynamics, policy response coefficients and indicators are not calibrated to a real city. OpenStreetMap routes do not contain live congestion or complete transit schedules. Environmental scores are comparative morphology proxies, not measured outcomes. The street overlays use per-way distance-weighted allocation and illustrative policy coefficients; the dashed candidate corridors are not proposed engineering designs or proof of a planned intervention. Network experiments use real mapped street geometry, but synthetic travellers are sampled uniformly from street nodes and policy portfolios only perturb assumed mode-choice utilities. Route-overlap, travel speeds and behaviour are simplified assumptions; the transit mode does not use actual transit routes or schedules. Outputs are not calibrated forecasts or measured travel times. Workspace storage is browser-local; cloud accounts and collaboration are not configured.

See docs/MODEL.md for model equations and assumptions, docs/RESEARCH_PROTOCOL.md for the real-network experimental design, and docs/ARCHITECTURE.md for system boundaries.
