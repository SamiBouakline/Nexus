import type { AgentProfile, AgentGroup, InterventionId, Mode } from './types';

function profileRandom(seed: number): { sample: () => number; state: () => number } {
  let state = seed >>> 0 || 1;
  const sample = () => {
    state = (state + 0x6D2B79F5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
  return { sample, state: () => state };
}

export function createAgentProfile(seed: number): { profile: AgentProfile; seed: number } {
  const random = profileRandom(seed);
  const sample = random.sample;
  const groups: AgentGroup[] = ['commuter', 'care', 'visitor', 'delivery'];
  const group = groups[Math.floor(sample() * groups.length)];
  const accessibilityNeed = group === 'care' && sample() < 0.26;
  const profile: AgentProfile = {
    group,
    carPreference: Math.min(1, Math.max(0, 0.18 + sample() * 0.72 + (group === 'delivery' ? 0.13 : 0))),
    transitAffinity: Math.min(1, Math.max(0, 0.16 + sample() * 0.78 + (group === 'visitor' ? 0.12 : 0))),
    walkTolerance: Math.min(1, Math.max(0, 0.12 + sample() * 0.82 + (group === 'care' ? 0.08 : 0))),
    costSensitivity: 0.15 + sample() * 0.8,
    scheduleFlexibility: Math.min(1, Math.max(0, 0.08 + sample() * 0.9 + (group === 'care' ? -0.12 : 0))),
    accessibilityNeed,
  };
  return { profile, seed: random.state() };
}

export function chooseAgentMode(profile: AgentProfile, interventions: InterventionId[], roll: number, responseScale = 1): Mode {
  const active = (id: InterventionId) => interventions.includes(id);
  const response = Number.isFinite(responseScale) ? Math.min(5, Math.max(0, responseScale)) : 1;
  const normalizedRoll = Number.isFinite(roll) ? Math.min(0.999999, Math.max(0, roll)) : 0.5;
  const car = profile.carPreference + response * ((active('congestion-pricing') ? -0.32 * profile.costSensitivity : 0) +
    (active('rapid-transit') ? -0.12 * profile.transitAffinity : 0) + (active('pedestrian-core') ? -0.07 : 0));
  const transit = profile.transitAffinity + response * ((active('rapid-transit') ? 0.28 : 0) + (active('mixed-use') ? 0.06 : 0));
  const walk = profile.walkTolerance + response * ((active('pedestrian-core') ? 0.2 : 0) +
    (active('green-network') ? 0.04 : 0) + (active('mixed-use') ? 0.08 : 0)) - (profile.accessibilityNeed ? 0.12 : 0);
  const utilities = [Math.exp(car * 1.45), Math.exp(walk * 1.45), Math.exp(transit * 1.45)];
  const total = utilities.reduce((sum, n) => sum + n, 0);
  const threshold = normalizedRoll * total;
  if (threshold < utilities[0]) return 'car';
  if (threshold < utilities[0] + utilities[1]) return 'walk';
  return 'transit';
}
