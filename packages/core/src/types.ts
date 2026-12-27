/** Shared domain types. No DOM, no network: usable in the web app, the API worker and the native shells. */
export type LngLat = [number, number];
export type Lang = 'ar' | 'en';
export type Text = Record<Lang, string>;

/** allow = no effect, avoid = soft cost, forbid = hard constraint. For "prefer …" items: neutral / preferred / required. */
export type Level = 'allow' | 'avoid' | 'forbid';
export type PrefId =
  | 'bridges' | 'elevatedBridges' | 'smallBridges' | 'crossings' | 'tunnels' | 'dirt' | 'sand' | 'gravel' | 'unpaved' | 'rough' | 'narrow' | 'steep' | 'curvy'
  | 'motorways' | 'tolls' | 'ferries' | 'preferMain' | 'preferMultilane' | 'preferPaved'
  | 'bumps' | 'roundabouts' | 'signals' | 'turns' | 'hardLefts' | 'uturns' | 'preferSignalized' | 'merges' | 'residential'
  | 'speedRange' | 'works' | 'stops'
  | 'preferLit' | 'flood' | 'closures' | 'remote' | 'preferServices' | 'preferFuel' | 'weather' | 'traffic';

export interface PrefParams {
  narrowWidthM: number;
  steepPercent: number;
  remoteKm: number;
  fuelKm: number;
  speedMin: number;
  speedMax: number;
}
export type Goal = 'fastest' | 'shortest' | 'comfort' | 'simple' | 'eco' | 'scenic' | 'vehicle';
/** What to do with roads whose state is not recorded, for preferences that are not "allow". */
export type UnknownPolicy = 'allow' | 'avoid' | 'forbid';
export type Budget = { kind: 'none' } | { kind: 'minutes'; value: number } | { kind: 'percent'; value: number };

export interface DrivingProfile {
  id: string;
  name: Text;
  builtin?: boolean;
  goal: Goal;
  levels: Partial<Record<PrefId, Level>>;
  params: PrefParams;
  unknown: UnknownPolicy;
  budget: Budget;
}

export type VehicleType = 'car' | 'suv' | 'sport' | 'van' | 'truck' | 'caravan' | 'motorcycle' | 'bus';
export type FuelType = 'petrol91' | 'petrol95' | 'diesel' | 'electric' | 'hybrid';
export interface Vehicle {
  id: string;
  name: string;
  type: VehicleType;
  lengthM: number;
  widthM: number;
  heightM: number;
  weightT: number;
  fuel: FuelType;
  tankL: number; // kWh for electric
  per100: number; // L (or kWh) per 100 km
  rangeKm?: number;
}

export interface Schedule { days: number[]; from: string; to: string } // days 0=Sunday, local times "HH:MM"
export interface Exclusion {
  id: string;
  kind: 'street' | 'segment' | 'junction' | 'area';
  name: string;
  level: 'avoid' | 'forbid';
  enabled: boolean;
  wayIds?: number[];
  polygon?: LngLat[]; // closed ring
  permanent: boolean;
  expiresAt?: string;
  schedule?: Schedule;
  source?: 'user' | 'report' | 'feed';
  createdAt: string;
}

export type ArrivalSide = 'any' | 'right' | 'left';
export interface Stop {
  point: LngLat;
  name?: string;
  via?: boolean; // shaping point created by dragging, not a stop
  side?: ArrivalSide;
  heading?: number; // direction of travel at this point
}

export interface PlanRequest {
  stops: Stop[];
  profile: DrivingProfile;
  vehicle?: Vehicle;
  exclusions?: Exclusion[];
  preferredWays?: number[];
  departAt?: string;
  tzOffsetMin?: number; // local offset used by schedules (Riyadh = 180)
  lang: Lang;
  alternatives?: boolean;
  roundTrip?: { minutes?: number; km?: number; heading?: number; seed?: number };
  hazards?: Hazard[]; // server side only: feeds and confirmed reports
  live?: { weather: boolean; traffic: boolean }; // server side only: which live sources answered
}
export interface Hazard {
  id: string;
  kind: 'closure' | 'works' | 'flood' | 'congestion' | 'weather';
  polygon: LngLat[];
  wayIds?: number[];
  speedFactor?: number;
  source: string;
  updatedAt?: string;
}

export type FeatureType =
  | 'bridge' | 'smallBridge' | 'crossing' | 'tunnel' | 'bump' | 'roundabout' | 'signal' | 'left' | 'uturn' | 'turn' | 'unpaved' | 'dirt' | 'narrow' | 'steep'
  | 'flood' | 'unlit' | 'toll' | 'ferry' | 'motorway' | 'residential' | 'barrier' | 'merge' | 'serviceRoad';
export interface RouteFeature { type: FeatureType; from: number; to: number; at: LngLat; lengthM: number; alongM: number; label?: string; facts?: Record<string, string> }

/** value===null means unknown. Never replace it with 0. */
export interface Metric {
  value: number | null;
  state: 'measured' | 'noneRecorded' | 'unknown';
  coverage: number | null; // share of the route length with recorded data, null = cannot be measured
}
export interface Violation { pref: PrefId; meters: number; count: number }
export interface Analysis {
  metrics: Record<
    'bridges' | 'smallBridges' | 'crossings' | 'tunnels' | 'tunnelLengthM' | 'bumps' | 'roundabouts' | 'signals' | 'turns' | 'lefts' | 'uturns' | 'merges'
    | 'pavedPct' | 'dirtPct' | 'narrowPct' | 'litPct' | 'ascendM' | 'descendM' | 'maxSlopePct' | 'fuelUse' | 'longestFuelGapKm',
    Metric
  >;
  roadClasses: Record<string, number>; // share 0..1
  complexity: number; // 0..100, see docs/ALGORITHMS.md
  match: number; // 0..100
  matchConfidence: number; // 0..100
  unknowns: { pref: PrefId; share: number }[];
  violations: Violation[];
  vehicleDataShare: number | null;
}
export interface Instruction { text: string; sign: number; street: string; distance: number; timeMs: number; from: number; to: number; exit?: number }
export type Detail = [number, number, string | number | boolean | null];
export interface Route {
  id: string;
  /** full = keeps every requested avoidance (or as many as the road network allows) although it exceeds the time budget */
  role: 'preferred' | 'full' | 'fastest' | 'alternative';
  points: LngLat[];
  elevation?: number[];
  distance: number;
  timeMs: number;
  extraMs: number;
  extraM: number;
  withinBudget: boolean;
  strength: number; // 0..1 how much of the soft preferences fit in the budget
  instructions: Instruction[];
  features: RouteFeature[];
  analysis: Analysis;
  details: Record<string, Detail[]>;
  ways: number[];
  waypoints: LngLat[];
}
export interface Relaxation { kind: 'pref' | 'exclusion' | 'vehicle' | 'unknown' | 'side' | 'heading'; id: string; label: Text; extraMs?: number }
export interface PlanResult {
  status: 'ok' | 'infeasible' | 'overBudget';
  routes: Route[];
  relaxations: Relaxation[];
  unmet?: PrefId[]; // avoided items that no road combination keeps out completely
  unavailable: PrefId[]; // active preferences the current data/engine cannot evaluate
  notes: Text[];
  data: EngineMeta;
}
export interface EngineMeta { engine: string; dataset: string; dataDate: string; importDate: string; bbox: [number, number, number, number]; elevation: boolean; places?: number; roadNodes?: number }

export interface Place { id: string; kind: string; name: string; nameAr?: string; nameEn?: string; detail?: string; lat: number; lon: number; offsetM?: number; alongM?: number }
