import { describe, expect, it } from 'vitest';
import { createAgentProfile, chooseAgentMode } from '../src/simulation/agent-behaviour';
import { analyzeEnvironment } from '../src/geography/environment-model';
import { normalizeOverpass, shortestStreetRoute } from '../src/geography/openstreetmap';
import { createInitialState, applyIntervention } from '../src/simulation/engine';

const bounds = { west: -75.01, south: 45.01, east: -74.99, north: 45.03 };
describe('NEXUS research capabilities', () => {
  it('creates stable but heterogeneous traveller profiles', () => {
    expect(createAgentProfile(41)).toEqual(createAgentProfile(41));
    const profiles = Array.from({ length: 60 }, (_, i) => createAgentProfile(i + 1).profile);
    expect(new Set(profiles.map((profile) => profile.group)).size).toBeGreaterThan(1);
    expect(profiles.some((profile) => profile.accessibilityNeed)).toBe(true);
    expect(profiles.every((profile) => profile.walkTolerance >= 0 && profile.walkTolerance <= 1)).toBe(true);
  });
  it('normalizes invalid random rolls and bounds extreme response scales', () => {
    const profile = { group: 'commuter' as const, carPreference: 0.6, transitAffinity: 0.4, walkTolerance: 0.3, costSensitivity: 0.7, scheduleFlexibility: 0.5, accessibilityNeed: false };
    expect(chooseAgentMode(profile, [], Number.NaN)).toBe(chooseAgentMode(profile, [], 0.5));
    expect(chooseAgentMode(profile, [], -10)).toBe(chooseAgentMode(profile, [], 0));
    expect(chooseAgentMode(profile, [], 10)).toBe(chooseAgentMode(profile, [], 0.999999));
    expect(['car', 'walk', 'transit']).toContain(chooseAgentMode(profile, ['rapid-transit'], 0.5, 1e308));
  });
  it('allows agent choice to respond to interventions', () => {
    const profile = { group: 'commuter' as const, carPreference: 0.9, transitAffinity: 0.25, walkTolerance: 0.15, costSensitivity: 0.95, scheduleFlexibility: 0.3, accessibilityNeed: false };
    expect(chooseAgentMode(profile, [], 0.5)).toBe('car');
    expect(chooseAgentMode(profile, ['congestion-pricing', 'rapid-transit'], 0.5)).not.toBe('car');
  });
  it('normalizes mapped geometry into a street graph and land-use features', () => {
    const dataset = normalizeOverpass('Test district', { lat: 45.02, lon: -75 }, bounds, { elements: [
      { type: 'way', id: 1, tags: { highway: 'residential', name: 'Main Street' }, geometry: [{ lat: 45.015, lon: -75.005 }, { lat: 45.02, lon: -75 }, { lat: 45.025, lon: -74.995 }] },
      { type: 'way', id: 2, tags: { highway: 'footway' }, geometry: [{ lat: 45.02, lon: -75 }, { lat: 45.022, lon: -75.002 }] },
      { type: 'way', id: 3, tags: { building: 'yes' }, geometry: [{ lat: 45.018, lon: -75.003 }, { lat: 45.018, lon: -75.002 }, { lat: 45.019, lon: -75.002 }, { lat: 45.019, lon: -75.003 }] },
      { type: 'way', id: 4, tags: { leisure: 'park', name: 'Pocket Park' }, geometry: [{ lat: 45.021, lon: -75.003 }, { lat: 45.021, lon: -75.001 }, { lat: 45.023, lon: -75.001 }, { lat: 45.023, lon: -75.003 }] },
      { type: 'node', id: 5, lat: 45.02, lon: -75.001, tags: { amenity: 'cafe' } },
    ] });
    expect(dataset.stats.roads).toBe(2); expect(dataset.stats.buildings).toBe(1);
    expect(dataset.stats.greenSpaces).toBe(1); expect(dataset.stats.amenities).toBe(1);
    expect(dataset.nodes.length).toBeGreaterThan(3);
    expect(shortestStreetRoute(dataset, dataset.nodes[0].id, dataset.nodes[2].id, 'balanced').length).toBeGreaterThan(1);
  });
  it('returns bounded environmental indicators from imported geometry', () => {
    const dataset = normalizeOverpass('Test district', { lat: 45.02, lon: -75 }, bounds, { elements: [
      { type: 'way', id: 1, tags: { highway: 'residential' }, geometry: [{ lat: 45.015, lon: -75.005 }, { lat: 45.02, lon: -75 }] },
      { type: 'way', id: 2, tags: { leisure: 'park' }, geometry: [{ lat: 45.018, lon: -75.003 }, { lat: 45.018, lon: -75.002 }, { lat: 45.019, lon: -75.002 }, { lat: 45.019, lon: -75.003 }] },
    ] });
    const base = analyzeEnvironment(dataset, createInitialState());
    const green = analyzeEnvironment(dataset, applyIntervention(createInitialState(), 'green-network'));
    expect(base.heatExposure).toBeGreaterThanOrEqual(0); expect(base.heatExposure).toBeLessThanOrEqual(100);
    expect(green.heatExposure).toBeLessThan(base.heatExposure);
    expect(base.walkability).toBeGreaterThanOrEqual(0); expect(base.walkability).toBeLessThanOrEqual(100);
  });
});
