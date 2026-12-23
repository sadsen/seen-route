import type { Detail, EngineMeta, Exclusion, Goal, Hazard, Instruction, Lang, Level, LngLat, Place, PrefId, PrefParams, Stop, UnknownPolicy, Vehicle } from './types.ts';

/** Provider-neutral description of what a route should cost. Each routing engine adapter translates it to its own language. */
export interface CostPlan {
  goal: Goal;
  strength: number;
  levels: Partial<Record<PrefId, Level>>;
  params: PrefParams;
  unknown: UnknownPolicy;
  vehicle?: Vehicle;
  exclusions: Exclusion[];
  hazards: Hazard[];
  preferredWays?: number[];
  /** avoided items that could not be kept out entirely: weigh them heavily so that as few as possible remain */
  minimize?: PrefId[];
  /** Seconds a driver would rather spend than drive one kilometre more. Keeps a route from going far around to save a minute. */
  perKmSec?: number;
}
export interface EngineQuery {
  stops: Stop[];
  cost: CostPlan;
  lang: Lang;
  alternatives?: number;
  roundTrip?: { meters: number; seed: number; heading?: number };
  geometry?: boolean; // false = only time/distance
}
export interface EnginePath {
  points: LngLat[];
  elevation?: number[];
  distance: number;
  timeMs: number;
  ascend: number | null;
  descend: number | null;
  instructions: Instruction[];
  details: Record<string, Detail[]>;
  waypoints: LngLat[];
}
export interface RoadNode { type: string; subtype: string; lat: number; lon: number; alongM: number }

/** Routing back-end. Implementations: GraphHopperEngine. A future on-device engine implements the same interface. */
export interface RoutingEngine {
  readonly id: string;
  capabilities(): Promise<ReadonlySet<string>>;
  meta(): Promise<EngineMeta>;
  route(q: EngineQuery): Promise<{ paths: EnginePath[]; unsupported: PrefId[] }>;
  annotate?(points: LngLat[], ways: Detail[]): Promise<RoadNode[]>;
}
export interface SearchProvider { search(q: string, near: LngLat | null, lang: Lang, limit: number): Promise<Place[]> }
export interface PlacesProvider {
  near(kinds: string[], at: LngLat, radiusM: number): Promise<Place[]>;
  corridor(points: LngLat[], kinds: string[], radiusM: number): Promise<Place[]>;
}
/** Live conditions (closures, works, congestion, weather areas). */
export interface HazardProvider { readonly id: string; hazards(bbox: [number, number, number, number]): Promise<Hazard[]> }
export interface WeatherSample { at: LngLat; time: string; tempC: number | null; precipMm: number | null; windKmh: number | null; gustKmh: number | null; visibilityM: number | null; code: number | null }
export interface WeatherProvider { readonly id: string; attribution: string; sample(points: { at: LngLat; time: string }[]): Promise<WeatherSample[]> }
export interface CommandParser { readonly id: string; parse(text: string, lang: Lang): Promise<unknown> } // result is always re-validated

export type EngineErrorCode = 'NO_ROUTE' | 'POINT_NOT_FOUND' | 'OUT_OF_BOUNDS' | 'TOO_COMPLEX' | 'BAD_REQUEST' | 'UNAVAILABLE';
export class EngineError extends Error {
  code: EngineErrorCode;
  pointIndex?: number;
  constructor(code: EngineErrorCode, message: string, pointIndex?: number) {
    super(message);
    this.code = code;
    this.pointIndex = pointIndex;
  }
}
