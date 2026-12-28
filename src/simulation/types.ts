export type Mode = 'car' | 'walk' | 'transit';
export type Layer = 'traffic' | 'activity' | 'zoning' | 'transit';
export type InterventionId = 'rapid-transit' | 'pedestrian-core' | 'mixed-use' | 'green-network' | 'congestion-pricing';
export type AgentGroup = 'commuter' | 'care' | 'visitor' | 'delivery';

export interface AgentProfile {
  group: AgentGroup;
  carPreference: number;
  transitAffinity: number;
  walkTolerance: number;
  costSensitivity: number;
  scheduleFlexibility: number;
  accessibilityNeed: boolean;
}
export interface Intervention { id: InterventionId; name: string; description: string; cost: number; implementedAt: number; }
export interface VehicleAgent {
  id: number; mode: Mode; route: number[]; segmentIndex: number; progress: number;
  purpose: 'work' | 'shopping' | 'leisure'; profile: AgentProfile;
}
export interface Business { id: number; node: number; sector: 'retail' | 'office' | 'food' | 'service'; revenue: number; capacity: number; }
export interface CityMetrics {
  traffic: number; commute: number; airQuality: number; livability: number;
  economicActivity: number; activeTrips: number; carShare: number;
}
export interface SimEvent { id: number; tick: number; title: string; detail: string; tone: 'neutral' | 'good' | 'warning'; }
export interface CityState {
  tick: number; seed: number; nextAgentId: number; budget: number; agents: VehicleAgent[];
  businesses: Business[]; interventions: Intervention[]; metrics: CityMetrics; events: SimEvent[];
}
export interface Scenario { id: string; name: string; subtitle: string; description: string; interventions: InterventionId[]; }
export interface ScenarioResult {
  scenario: string; metrics: CityMetrics;
  /** Sample standard deviation across independent deterministic seeds. */
  uncertainty?: Omit<CityMetrics, 'activeTrips'>;
  replicates?: number;
}
