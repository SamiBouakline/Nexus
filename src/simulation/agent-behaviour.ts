import type { AgentProfile, AgentGroup, InterventionId, Mode } from './types';

function draw(seed: number): [number, number] {
  let value = seed | 0;
  value ^= value << 13; value ^= value >>> 17; value ^= value << 5;
  const next = value >>> 0 || 1;
  return [next, next / 4294967296];
}
export function createAgentProfile(seed: number): { profile: AgentProfile; seed: number } {
  let nextSeed = seed >>> 0 || 1;
  let value = 0;
  const sample = () => { [nextSeed, value] = draw(nextSeed); return value; };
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
  return { profile, seed: nextSeed };
}
export function chooseAgentMode(profile: AgentProfile, interventions: InterventionId[], roll: number): Mode {
  const active = (id: InterventionId) => interventions.includes(id);
  const car = profile.carPreference + (active('congestion-pricing') ? -0.32 * profile.costSensitivity : 0) +
    (active('rapid-transit') ? -0.12 * profile.transitAffinity : 0) + (active('pedestrian-core') ? -0.07 : 0);
  const transit = profile.transitAffinity + (active('rapid-transit') ? 0.28 : 0) + (active('mixed-use') ? 0.06 : 0);
  const walk = profile.walkTolerance + (active('pedestrian-core') ? 0.2 : 0) +
    (active('green-network') ? 0.04 : 0) + (active('mixed-use') ? 0.08 : 0) - (profile.accessibilityNeed ? 0.12 : 0);
  const utilities = [Math.exp(car * 1.45), Math.exp(walk * 1.45), Math.exp(transit * 1.45)];
  const total = utilities.reduce((sum, n) => sum + n, 0);
  const threshold = Math.min(0.999999, Math.max(0, roll)) * total;
  if (threshold < utilities[0]) return 'car';
  if (threshold < utilities[0] + utilities[1]) return 'walk';
  return 'transit';
}
