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
