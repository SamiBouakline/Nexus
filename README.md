# NEXUS — Fieldnotes from a living city

**A city is a system. Change one thing.** NEXUS is an interactive agent-based simulation studio built around Meridian, a fictional metropolitan system. Introduce infrastructure and policy changes, watch autonomous journeys respond, and compare alternative futures across repeatable experiments.

> **Model boundary:** Meridian is entirely synthetic. Its street graph, agents, businesses, budgets, and indicators are illustrative. NEXUS is a simulation and software-engineering project, not a calibrated digital twin, planning recommendation, or forecast for a real city.

## Experience

- **A living network atlas.** A custom high-density canvas renderer shows district parcels, building footprints, parks, the estuary edge, a transit spine, congestion pressure, and moving journeys. Select a district to inspect its local activity.
- **Agent-based mobility.** 76 persistent synthetic journeys use car, walking, and transit modes. Routes traverse a connected 12 × 8 graph; congestion changes car speed and a rapid-transit intervention changes corridor service speed.
- **An evolving local economy.** 22 synthetic businesses have sectors, revenue, and capacity. Their activity changes gradually in response to demand and selected policy settings.
- **Five interventions.** Build a rapid-transit spine, pedestrian-first core, mixed-use districts, connected greenways, or congestion pricing. Each intervention has a one-time implementation cost from a finite $48B model budget.
- **Four policy portfolios.** Balanced growth, transit-first, people-first, and business-as-usual can be replayed from controlled initial conditions.
- **Multi-seed experiments.** The comparison tool runs each portfolio across eight deterministic seeds, reporting the mean and sample standard deviation for the modelled indicators.
- **A visible event stream.** Policy implementation and simulation milestones appear as dispatches from the world.

## Technical design

- React 18 + TypeScript
- Vite 6
- HTML Canvas 2D for the custom atlas renderer
- Deterministic seeded simulation engine with immutable state transitions
- Breadth-first shortest paths over a connected orthogonal graph
- Vitest for engine invariants, reproducibility, and ensemble behaviour
- GitHub Actions quality gate for tests and production builds
- Vercel configuration for deployment

The application runs entirely in the browser. There is no API key, external database, account system, or runtime data dependency.

## Run locally

Requires Node.js 20.19+ or 22.12+ and npm.

```bash
npm install
npm run dev
```

Open the local URL printed by Vite (usually `http://localhost:5173`).

## Quality checks

```bash
npm test
npm run build
```

`npm test` runs the deterministic simulation tests. `npm run build` performs the strict TypeScript check and creates the production bundle in `dist/`.

GitHub Actions runs both checks on pushes and pull requests targeting `main`.

## Deploy to Vercel

Import this repository into Vercel. The included `vercel.json` configures the Vite build command and `dist` output directory. No environment variables are required.

## Repository map

```text
.
├── .github/workflows/ci.yml       # CI quality gates
├── docs/
│   ├── ARCHITECTURE.md            # Runtime boundaries and determinism
│   └── MODEL.md                   # Equations, rules, scope, limitations
├── public/favicon.svg             # NEXUS mark
├── src/
│   ├── components/CityCanvas.tsx  # Custom atlas renderer
│   ├── simulation/engine.ts       # Agent-based model and experiments
│   ├── simulation/types.ts        # Simulation domain types
│   ├── App.tsx                    # Application shell and controls
│   ├── index.css                  # Fieldnotes visual system
│   └── main.tsx                   # React entry point
├── tests/engine.test.ts           # Simulation tests
├── index.html
├── package.json
├── tsconfig.json
├── vercel.json
└── vite.config.ts
```

For a deeper explanation of the model, see [`docs/MODEL.md`](docs/MODEL.md). For the project boundaries and simulation architecture, see [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md).
