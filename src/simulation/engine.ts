import type {
  Business,
  CityMetrics,
  CityState,
  Intervention,
  InterventionId,
  Scenario,
  ScenarioResult,
  SimEvent,
  VehicleAgent,
} from './types';

export const GRID = { columns: 12, rows: 8 } as const;
export const INITIAL_BUDGET = 48;
export const TICKS_PER_DAY = 120;

export const INTERVENTIONS: Record<InterventionId, Omit<Intervention, 'implementedAt'>> = {
  'rapid-transit': { id: 'rapid-transit', name: 'Rapid transit spine', description: 'A high-frequency cross-city line shifts longer journeys away from private cars.', cost: 18 },
  'pedestrian-core': { id: 'pedestrian-core', name: 'Pedestrian-first core', description: 'A low-traffic central district makes short journeys safer and more attractive on foot.', cost: 6 },
  'mixed-use': { id: 'mixed-use', name: 'Mixed-use zoning', description: 'Homes, workplaces, and services move closer together.', cost: 8 },
  'green-network': { id: 'green-network', name: 'Connected greenways', description: 'Linked parks and shaded corridors improve environmental comfort.', cost: 9 },
  'congestion-pricing': { id: 'congestion-pricing', name: 'Congestion pricing', description: 'A peak-hour road charge reduces discretionary central car journeys.', cost: 3 },
};

export const SCENARIOS: Scenario[] = [
  { id: 'balanced', name: 'Balanced growth', subtitle: 'A mixed policy portfolio', description: 'Transit, local destinations, and a greener public realm.', interventions: ['rapid-transit', 'mixed-use', 'green-network'] },
  { id: 'transit', name: 'Transit-first', subtitle: 'Move more people, not more cars', description: 'High-capacity transit and managed peak road demand.', interventions: ['rapid-transit', 'congestion-pricing'] },
  { id: 'people', name: 'People-first', subtitle: 'Make short trips better', description: 'Reclaim central streets and connect neighbourhoods.', interventions: ['pedestrian-core', 'green-network', 'mixed-use'] },
  { id: 'baseline', name: 'Business as usual', subtitle: 'No new interventions', description: 'Keep current policy settings unchanged.', interventions: [] },
];

const sectors: Business['sector'][] = ['retail', 'office', 'food', 'service'];
const purposes: VehicleAgent['purpose'][] = ['work', 'shopping', 'leisure'];
const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
const round1 = (value: number) => Math.round(value * 10) / 10;

function random(seed: number): [number, number] {
  let value = seed | 0;
  value ^= value << 13;
  value ^= value >>> 17;
  value ^= value << 5;
  const next = value >>> 0 || 1;
  return [next, next / 4294967296];
}

export function nodeId(column: number, row: number): number {
  return row * GRID.columns + column;
}
export function nodePosition(node: number): { column: number; row: number } {
  return { column: node % GRID.columns, row: Math.floor(node / GRID.columns) };
}

export function shortestPath(start: number, destination: number): number[] {
  if (start === destination) return [start];
  const queue = [start];
  const previous = new Map<number, number>();
  const visited = new Set<number>([start]);
  for (let head = 0; head < queue.length; head += 1) {
    const current = queue[head];
    const { column, row } = nodePosition(current);
    const neighbours = [
      ...(column > 0 ? [nodeId(column - 1, row)] : []),
      ...(column < GRID.columns - 1 ? [nodeId(column + 1, row)] : []),
      ...(row > 0 ? [nodeId(column, row - 1)] : []),
      ...(row < GRID.rows - 1 ? [nodeId(column, row + 1)] : []),
    ];
    for (const next of neighbours) {
      if (visited.has(next)) continue;
      visited.add(next);
      previous.set(next, current);
      if (next === destination) {
        const path = [destination];
        let cursor = destination;
        while (cursor !== start) {
          cursor = previous.get(cursor)!;
          path.push(cursor);
        }
        return path.reverse();
      }
      queue.push(next);
    }
  }
  return [start];
}

function has(interventions: Intervention[], id: InterventionId): boolean {
  return interventions.some((item) => item.id === id);
}

function createTrip(id: number, seed: number, interventions: Intervention[]): [VehicleAgent, number] {
  let nextSeed = seed;
  let value: number;
  [nextSeed, value] = random(nextSeed);
  const start = Math.floor(value * GRID.columns * GRID.rows);
  [nextSeed, value] = random(nextSeed);
  let destination = Math.floor(value * GRID.columns * GRID.rows);
  if (destination === start) destination = (destination + 17) % (GRID.columns * GRID.rows);
  [nextSeed, value] = random(nextSeed);
  let carProbability = 0.53;
  if (has(interventions, 'rapid-transit')) carProbability -= 0.17;
  if (has(interventions, 'pedestrian-core')) carProbability -= 0.08;
  if (has(interventions, 'mixed-use')) carProbability -= 0.06;
  if (has(interventions, 'congestion-pricing')) carProbability -= 0.12;
  const walkProbability = 0.25 + (has(interventions, 'pedestrian-core') ? 0.1 : 0) + (has(interventions, 'mixed-use') ? 0.08 : 0);
  const mode: VehicleAgent['mode'] = value < Math.max(0.12, carProbability)
    ? 'car'
    : value < Math.max(0.12, carProbability) + walkProbability ? 'walk' : 'transit';
  [nextSeed, value] = random(nextSeed);
  const purpose = purposes[Math.floor(value * purposes.length)];
  return [{ id, mode, route: shortestPath(start, destination), segmentIndex: 0, progress: 0, purpose }, nextSeed];
}

function createBusinesses(): Business[] {
  return Array.from({ length: 22 }, (_, index) => ({
    id: index + 1,
    node: (index * 19 + 7) % (GRID.columns * GRID.rows),
    sector: sectors[index % sectors.length],
    revenue: 62 + ((index * 13) % 34),
    capacity: 100,
  }));
}

function calculateMetrics(state: Pick<CityState, 'agents' | 'businesses' | 'interventions'>): CityMetrics {
  const count = Math.max(1, state.agents.length);
  const cars = state.agents.filter((agent) => agent.mode === 'car').length;
  const carShare = cars / count * 100;
  const edgeLoads = new Map<string, number>();
  for (const agent of state.agents) {
    if (agent.mode !== 'car' || agent.segmentIndex >= agent.route.length - 1) continue;
    const key = [agent.route[agent.segmentIndex], agent.route[agent.segmentIndex + 1]].sort((a, b) => a - b).join(':');
    edgeLoads.set(key, (edgeLoads.get(key) ?? 0) + 1);
  }
  const meanLoad = [...edgeLoads.values()].reduce((sum, value) => sum + value, 0) / Math.max(1, edgeLoads.size);
  const traffic = clamp(carShare * 0.72 + meanLoad * 3.8, 5, 95);
  const transitBoost = has(state.interventions, 'rapid-transit') ? 3.4 : 0;
  const localTripBoost = has(state.interventions, 'mixed-use') ? 2.5 : 0;
  const commute = clamp(13.5 + traffic * 0.16 - transitBoost - localTripBoost, 7, 36);
  const airQuality = clamp(91 - carShare * 0.31 + (has(state.interventions, 'green-network') ? 8 : 0) + transitBoost, 25, 98);
  const livability = clamp(48 + (has(state.interventions, 'pedestrian-core') ? 9 : 0) + localTripBoost * 1.5 + (has(state.interventions, 'green-network') ? 7 : 0) + transitBoost * 0.75 - traffic * 0.07, 20, 96);
  const economicActivity = state.businesses.reduce((sum, item) => sum + item.revenue, 0) / Math.max(1, state.businesses.length);
  return {
    traffic: round1(traffic),
    commute: round1(commute),
    airQuality: round1(airQuality),
    livability: round1(livability),
    economicActivity: round1(economicActivity),
    activeTrips: state.agents.length,
    carShare: round1(carShare),
  };
}

function addEvent(events: SimEvent[], tick: number, title: string, detail: string, tone: SimEvent['tone'], id: number): SimEvent[] {
  return [{ id, tick, title, detail, tone }, ...events].slice(0, 7);
}

export function createInitialState(seed = 20261227): CityState {
  let nextSeed = seed >>> 0 || 1;
  const agents: VehicleAgent[] = [];
  for (let index = 0; index < 76; index += 1) {
    const [agent, updatedSeed] = createTrip(index + 1, nextSeed, []);
    agents.push(agent);
    nextSeed = updatedSeed;
  }
  const businesses = createBusinesses();
  const state: CityState = {
    tick: 0,
    seed: nextSeed,
    nextAgentId: agents.length + 1,
    budget: INITIAL_BUDGET,
    agents,
    businesses,
    interventions: [],
    metrics: { traffic: 0, commute: 0, airQuality: 0, livability: 0, economicActivity: 0, activeTrips: agents.length, carShare: 0 },
    events: [{ id: 1, tick: 0, title: 'Simulation initialized', detail: 'The synthetic city is ready. Start the world clock or introduce an intervention.', tone: 'neutral' }],
  };
  state.metrics = calculateMetrics(state);
  return state;
}

export function applyIntervention(state: CityState, id: InterventionId): CityState {
  if (has(state.interventions, id) || state.budget < INTERVENTIONS[id].cost) return state;
  const intervention: Intervention = { ...INTERVENTIONS[id], implementedAt: state.tick };
  const next: CityState = {
    ...state,
    budget: round1(state.budget - intervention.cost),
    interventions: [...state.interventions, intervention],
    agents: state.agents.map((agent) => ({ ...agent, route: [...agent.route] })),
    businesses: state.businesses.map((business) => ({ ...business })),
  };
  next.events = addEvent(state.events, state.tick, intervention.name + ' implemented', intervention.description + ' — allocated $' + intervention.cost.toFixed(1) + 'B.', 'good', state.tick + state.events.length + 2);
  next.metrics = calculateMetrics(next);
  return next;
}

export function stepSimulation(state: CityState): CityState {
  let seed = state.seed;
  const occupancy = new Map<string, number>();
  for (const agent of state.agents) {
    if (agent.mode !== 'car' || agent.segmentIndex >= agent.route.length - 1) continue;
    const key = [agent.route[agent.segmentIndex], agent.route[agent.segmentIndex + 1]].sort((a, b) => a - b).join(':');
    occupancy.set(key, (occupancy.get(key) ?? 0) + 1);
  }
  const agents = state.agents.map((agent) => {
    const updated = { ...agent, route: [...agent.route] };
    if (updated.segmentIndex >= updated.route.length - 1) {
      const [trip, nextSeed] = createTrip(updated.id, seed, state.interventions);
      seed = nextSeed;
      return trip;
    }
    const from = updated.route[updated.segmentIndex];
    const to = updated.route[updated.segmentIndex + 1];
    const key = [from, to].sort((a, b) => a - b).join(':');
    const load = occupancy.get(key) ?? 0;
    const baseSpeed = updated.mode === 'transit'
      ? (has(state.interventions, 'rapid-transit') ? 0.48 : 0.34)
      : updated.mode === 'walk' ? 0.16 : 0.3;
    const penalty = updated.mode === 'car' ? 1 + Math.max(0, load - 2) * 0.17 : 1;
    updated.progress += baseSpeed / penalty;
    if (updated.progress >= 1) {
      updated.progress -= 1;
      updated.segmentIndex += 1;
      if (updated.segmentIndex >= updated.route.length - 1) {
        const [trip, nextSeed] = createTrip(updated.id, seed, state.interventions);
        seed = nextSeed;
        return trip;
      }
    }
    return updated;
  });

  const tick = state.tick + 1;
  const preUpdate = calculateMetrics({ agents, businesses: state.businesses, interventions: state.interventions });
  const demand = 0.82 + preUpdate.livability / 260 + preUpdate.economicActivity / 800;
  const businesses = state.businesses.map((business) => {
    const sectorFactor = business.sector === 'retail' || business.sector === 'food' ? 1.00004 : 0.99998;
    const mixedUseBoost = has(state.interventions, 'mixed-use') ? 1.00007 : 1;
    const transitBoost = has(state.interventions, 'rapid-transit') ? 1.000035 : 1;
    return { ...business, revenue: round1(clamp(business.revenue * (0.9999 + demand * 0.0001) * sectorFactor * mixedUseBoost * transitBoost, 30, 150)) };
  });
  const next: CityState = { ...state, tick, seed, agents, businesses };
  const metrics = calculateMetrics(next);
  let events = state.events;
  if (tick % TICKS_PER_DAY === 0) events = addEvent(events, tick, 'Day ' + Math.floor(tick / TICKS_PER_DAY) + ' review', 'The model completed ' + tick + ' simulation steps. Average commute is ' + metrics.commute.toFixed(1) + ' minutes.', 'neutral', tick + 10);
  if (tick % 95 === 0 && metrics.traffic > 50) events = addEvent(events, tick, 'Elevated network pressure', 'Car demand is creating additional delay on occupied street segments.', 'warning', tick + 11);
  next.events = events;
  next.metrics = metrics;
  return next;
}

export function getAgentPosition(agent: VehicleAgent): { x: number; y: number } {
  const from = nodePosition(agent.route[Math.min(agent.segmentIndex, agent.route.length - 1)]);
  const to = nodePosition(agent.route[Math.min(agent.segmentIndex + 1, agent.route.length - 1)]);
  return {
    x: from.column + (to.column - from.column) * agent.progress,
    y: from.row + (to.row - from.row) * agent.progress,
  };
}

export function getRoadLoad(state: CityState): number[] {
  const loads = Array.from({ length: GRID.columns * GRID.rows }, () => 0);
  for (const agent of state.agents) {
    if (agent.mode === 'car') loads[agent.route[Math.min(agent.segmentIndex, agent.route.length - 1)]] += 1;
  }
  return loads;
}

export function runScenarioEnsemble(replicates = 8, steps = 180, baseSeed = 20261227): ScenarioResult[] {
  if (!Number.isInteger(replicates) || replicates < 2 || replicates > 64) throw new RangeError('replicates must be an integer from 2 through 64');
  if (!Number.isInteger(steps) || steps < 0 || steps > 10000) throw new RangeError('steps must be an integer from 0 through 10000');
  return SCENARIOS.map((scenario) => {
    const samples: CityMetrics[] = [];
    for (let replicate = 0; replicate < replicates; replicate += 1) {
      let current = createInitialState((baseSeed + Math.imul(replicate, 0x9e3779b9)) >>> 0 || 1);
      for (const id of scenario.interventions) current = applyIntervention(current, id);
      for (let step = 0; step < steps; step += 1) current = stepSimulation(current);
      samples.push(current.metrics);
    }
    const keys = ['traffic', 'commute', 'airQuality', 'livability', 'economicActivity', 'carShare'] as const;
    const metrics: CityMetrics = { traffic: 0, commute: 0, airQuality: 0, livability: 0, economicActivity: 0, activeTrips: samples[0].activeTrips, carShare: 0 };
    const uncertainty: Omit<CityMetrics, 'activeTrips'> = { traffic: 0, commute: 0, airQuality: 0, livability: 0, economicActivity: 0, carShare: 0 };
    for (const key of keys) {
      const mean = samples.reduce((sum, sample) => sum + sample[key], 0) / replicates;
      const variance = samples.reduce((sum, sample) => sum + (sample[key] - mean) ** 2, 0) / (replicates - 1);
      metrics[key] = round1(mean);
      uncertainty[key] = round1(Math.sqrt(variance));
    }
    return { scenario: scenario.name, metrics, uncertainty, replicates };
  });
}
