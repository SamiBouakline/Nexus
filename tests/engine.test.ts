import { describe, expect, it } from 'vitest';
import {
  applyIntervention,
  createInitialState,
  getAgentPosition,
  getRoadLoad,
  GRID,
  INTERVENTIONS,
  runScenarioEnsemble,
  shortestPath,
  stepSimulation,
} from '../src/simulation/engine';

describe('NEXUS simulation engine', () => {
  it('creates a deterministic world from the same seed', () => {
    expect(createInitialState(123456)).toEqual(createInitialState(123456));
  });

  it('initializes the complete synthetic world', () => {
    const state = createInitialState();
    expect(state.agents).toHaveLength(76);
    expect(state.businesses).toHaveLength(22);
    expect(state.metrics.activeTrips).toBe(76);
    expect(state.budget).toBe(48);
    expect(Number.isFinite(state.metrics.traffic)).toBe(true);
  });

  it('routes across the complete connected grid with shortest paths', () => {
    const route = shortestPath(0, GRID.columns * GRID.rows - 1);
    expect(route[0]).toBe(0);
    expect(route[route.length - 1]).toBe(95);
    expect(route).toHaveLength(GRID.columns + GRID.rows - 1);
    expect(new Set(route).size).toBe(route.length);
  });

  it('returns interpolated agent positions inside the world grid', () => {
    const state = createInitialState();
    for (const agent of state.agents) {
      const position = getAgentPosition(agent);
      expect(position.x).toBeGreaterThanOrEqual(0);
      expect(position.x).toBeLessThan(GRID.columns);
      expect(position.y).toBeGreaterThanOrEqual(0);
      expect(position.y).toBeLessThan(GRID.rows);
    }
  });

  it('applies an intervention once and accounts for its budget', () => {
    const state = createInitialState();
    const next = applyIntervention(state, 'rapid-transit');
    expect(next.budget).toBe(48 - INTERVENTIONS['rapid-transit'].cost);
    expect(next.interventions.map((item) => item.id)).toContain('rapid-transit');
    expect(applyIntervention(next, 'rapid-transit')).toBe(next);
    expect(state.budget).toBe(48);
    expect(state.interventions).toHaveLength(0);
  });

  it('does not mutate the previous state when advancing a tick', () => {
    const state = createInitialState(9);
    const snapshot = structuredClone(state);
    const next = stepSimulation(state);
    expect(state).toEqual(snapshot);
    expect(next).not.toBe(state);
    expect(next.tick).toBe(1);
    expect(next.agents).toHaveLength(76);
    expect(next.businesses).toHaveLength(22);
  });

  it('keeps model values and business revenue bounded during long runs', () => {
    let state = createInitialState();
    for (let tick = 0; tick < 500; tick += 1) state = stepSimulation(state);
    expect(state.tick).toBe(500);
    expect(state.agents).toHaveLength(76);
    expect(state.businesses.every((business) => business.revenue >= 30 && business.revenue <= 150)).toBe(true);
    for (const metric of Object.values(state.metrics)) expect(Number.isFinite(metric)).toBe(true);
    expect(state.metrics.traffic).toBeGreaterThanOrEqual(5);
    expect(state.metrics.traffic).toBeLessThanOrEqual(95);
    expect(state.metrics.airQuality).toBeGreaterThanOrEqual(25);
    expect(state.metrics.airQuality).toBeLessThanOrEqual(98);
  });

  it('produces stable multi-seed experiments with finite variation', () => {
    const first = runScenarioEnsemble(3, 24, 77);
    const second = runScenarioEnsemble(3, 24, 77);
    expect(first).toEqual(second);
    expect(first).toHaveLength(4);
    for (const scenario of first) {
      expect(scenario.replicates).toBe(3);
      for (const metric of Object.values(scenario.metrics)) expect(Number.isFinite(metric)).toBe(true);
      for (const metric of Object.values(scenario.uncertainty ?? {})) expect(Number.isFinite(metric)).toBe(true);
    }
  });

  it('rejects nonsensical experiment sizes', () => {
    expect(() => runScenarioEnsemble(1, 10)).toThrow(RangeError);
    expect(() => runScenarioEnsemble(2, -1)).toThrow(RangeError);
    expect(() => runScenarioEnsemble(65, 10)).toThrow(RangeError);
  });

  it('reports occupied roads without producing invalid loads', () => {
    const loads = getRoadLoad(createInitialState());
    expect(loads).toHaveLength(96);
    expect(loads.every((load) => Number.isInteger(load) && load >= 0)).toBe(true);
  });
});
