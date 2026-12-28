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
