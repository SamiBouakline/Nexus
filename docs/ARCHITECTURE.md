# Architecture and engineering notes

## Application boundaries

- `src/simulation/types.ts`: domain types for the world, agents, businesses, policies, events, and experiments.
- `src/simulation/engine.ts`: pure state transitions, deterministic random-number generation, pathfinding, policy application, metrics, and experiment runner.
- `src/components/CityCanvas.tsx`: high-density Canvas 2D rendering and pointer-to-district selection. The renderer consumes state; it does not own or mutate simulation data.
- `src/App.tsx`: React application shell, simulation lifecycle, layer selection, policy controls, and experiment presentation.
- `src/index.css`: responsive visual system and interaction states.
- `tests/engine.test.ts`: deterministic, routing, immutability, bounds, and experiment regression tests.

## Determinism contract

The pseudo-random generator state belongs to `CityState.seed`. Engine operations return new state objects and avoid browser globals, clocks, and network access. The same seed and same ordered policy sequence produce the same result. Rendering and UI code are deliberately kept outside the engine.

## Verification

```bash
npm test
npm run build
```

The build runs strict TypeScript checking before Vite produces the static application bundle. GitHub Actions runs both checks on pushes and pull requests to `main`.

## Deployment

The project is a browser-only Vite app. Import the repository into Vercel; `vercel.json` sets the build command and `dist` output. No secret environment variables or server-side services are required.


## Research workbench boundaries

The OpenStreetMap connector is isolated in src/geography/openstreetmap.ts. It performs an explicit place search, obtains a small map extract, normalizes OSM ways into features and a directed street graph, and exposes routing operations separately from simulation state. The UI can render that dataset and export it as GeoJSON. External services are not called by the simulation engine.

The environmental proxy layer is a pure calculation over a geographic dataset and selected policy interventions. It deliberately labels outputs as proxies and does not represent sensor or observation ingestion.

Traveller behavioural profiles are generated from the deterministic PRNG stream and carried with each agent. The mode-choice function is pure, making its intervention response testable.

Larger scenario ensembles run in src/workers/experiment.worker.ts. Named research sessions use browser IndexedDB through src/workspace/projects.ts. Neither service currently depends on a hosted database, identity provider, or serverless simulation backend.


## Network experiment architecture

- `src/research/urban-experiment.ts`: deterministic trip-population generation, mode-constrained directed Dijkstra routing, aggregate route-overlap congestion approximations, policy portfolio evaluation, replicate aggregation, matched counterfactuals, one-factor sensitivity sweeps, geographic quadrant summaries, dataset fingerprinting, and Markdown / CSV serialization.
- `src/workers/network-experiment.worker.ts`: executes the network experiment away from the UI thread.
- `src/components/NetworkResearchLab.tsx`: exposes study settings, policy comparisons, paired deltas, sensitivity results, zone-level outputs, and research artifact downloads.
- `src/components/ResearchStudio.tsx`: passes the currently imported OSM extract into the network lab.

The network engine is a separate model from Meridian. It uses the imported directed street graph for trip routes and keeps the same random trip population fixed across policy portfolios within each replicate. Walking and motor-accessible route graphs are built from OSM highway classes. A transit choice shares the motor-accessible graph with a distinct assumed speed; there is no GTFS ingestion in this version.

The dataset fingerprint covers the directed nodes and edges used by the route engine. Reproducing a study requires preserving the corresponding OSM extract, because public map data can change after the original import.


## External reference data and validation

- src/geography/reference-data.ts: validates GeoJSON and extracts facility references from Point, MultiPoint, Polygon and MultiPolygon geometries. It enforces WGS84 coordinate ranges, declared CRS checks, 50 MB input and 10,000-record safeguards. Zipped Shapefiles are decoded with shpjs.
- src/geography/reference-sources.ts: on-demand, bounding-envelope-clipped adapter for the City of Toronto Parks and Recreation Facilities ArcGIS FeatureServer. The source adapter is used only when the study boundary intersects Toronto.
- src/geography/validation.ts: one-to-one category-aware maximum-cardinality facility matching, point-in-polygon and point-to-boundary comparison for polygon references, and observed-walking-time error statistics.
- src/components/ValidationLaboratory.tsx: source metadata capture, native file import, official Toronto source fetch, CSV templates, result views and JSON reports.

Reference records are kept in a separate validation input. They are never inserted into the OSM feature collection, so independently sourced evidence is not mislabelled as OSM content. Polygon matching is a point-to-polygon containment/distance test, not polygon IoU or boundary conflation.

## Reproducible experiment design

src/research/urban-experiment.ts precomputes deterministic sampling weights from nearby OSM buildings and amenities for the optional built-form demand proxy. The uniform design remains available as a baseline. The report fingerprint includes node coordinates, directed edge attributes, feature kinds, tags and feature geometry. Metric summaries include sample counts, standard deviations, minima/maxima and Student-t 95% intervals for the mean. These intervals describe the selected model ensemble, not uncertainty about a real city.

## Portable workspace packages

src/workspace/package.ts creates and validates the versioned .nexus.json package format. A SHA-256 checksum detects content changes before a workspace is imported. The UI creates a new local project on import rather than overwriting an existing ID. IndexedDB remains the only configured workspace store; there is no shared database, identity provider or cloud sync service in this deployment. A cloud backend must add authentication, per-user authorization, private storage, retention controls and rate limits before public sharing should be enabled.


## Scheduled transit subsystem

src/geography/gtfs.ts owns GTFS archive validation, CSV table parsing, transit domain types, calendar activation and the earliest-arrival Connection Scan Algorithm. src/workers/gtfs.worker.ts owns the current session's imported feed and serves both parse and query messages, keeping ZIP decompression, table validation, and schedule scanning off the UI thread. src/components/TransitResearchLab.tsx records user-supplied provenance, presents network/coverage summaries, and exports an itinerary-level JSON audit record.

The transit subsystem is deliberately separate from GeoDataset and from the synthetic Meridian engine. GTFS shapes/stops describe scheduled transit; the OSM graph describes mapped streets. No automatic merging or implied walking connection is performed. The UI only reports how many feed stops fall inside the current OSM extract bounding box, not how many are accessible on foot. The imported feed is session-scoped, not written to IndexedDB or included in .nexus.json packages yet.
