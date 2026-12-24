import type { Detail, EngineMeta, Lang, LngLat, Place } from './types.ts';
import { compileGraphHopper } from './compile.ts';
import { EngineError, type EnginePath, type EngineQuery, type PlacesProvider, type RoadNode, type RoutingEngine, type SearchProvider } from './providers.ts';

type Fetch = (url: string, init?: RequestInit) => Promise<Response>;
export const DETAILS = ['road_environment', 'road_class', 'surface', 'smoothness', 'track_type', 'toll', 'max_speed', 'average_speed', 'osm_way_id', 'max_height', 'max_width', 'max_weight', 'average_slope', 'max_slope', 'curvature',
  'seen_bump', 'seen_signal', 'seen_lit', 'seen_flood', 'seen_elevated', 'seen_small_bridge', 'seen_crossing', 'seen_works', 'seen_link', 'seen_rb', 'seen_uturn', 'seen_scenic', 'seen_lanes', 'seen_width', 'seen_service_km', 'seen_fuel_km'];

interface GhPath {
  distance: number; time: number; ascend?: number; descend?: number;
  points: { coordinates: [number, number, number?][] };
  snapped_waypoints: { coordinates: [number, number, number?][] };
  instructions?: { text: string; sign: number; street_name?: string; distance: number; time: number; interval: [number, number]; exit_number?: number }[];
  details?: Record<string, Detail[]>;
}

export class GraphHopperEngine implements RoutingEngine, SearchProvider, PlacesProvider {
  readonly id = 'graphhopper';
  private base: string;
  private fetch: Fetch;
  private headers: Record<string, string>;
  private caps?: Promise<ReadonlySet<string>>;
  private metaCache?: { at: number; value: Promise<EngineMeta> };
  constructor(base: string, f: Fetch = (u, i) => fetch(u, i), headers: Record<string, string> = {}) {
    this.base = base.replace(/\/$/, '');
    this.fetch = f;
    this.headers = headers;
  }

  private async call<T>(path: string, body?: unknown): Promise<T> {
    let res: Response;
    try {
      res = await this.fetch(this.base + path, body === undefined
        ? { headers: this.headers, signal: AbortSignal.timeout(30000) }
        : { method: 'POST', headers: { ...this.headers, 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(30000) });
    } catch (e) {
      throw new EngineError('UNAVAILABLE', `routing engine unreachable: ${(e as Error).message}`);
    }
    const text = await res.text();
    let json: unknown;
    try { json = JSON.parse(text); } catch { throw new EngineError('UNAVAILABLE', `routing engine returned HTTP ${res.status}`); }
    if (!res.ok) {
      const err = json as { message?: string; hints?: { details?: string; point_index?: number }[] };
      const d = err.hints?.[0]?.details ?? '', msg = err.message ?? 'engine error', idx = err.hints?.[0]?.point_index;
      if (d.includes('ConnectionNotFound')) throw new EngineError('NO_ROUTE', msg);
      if (d.includes('PointNotFound')) throw new EngineError('POINT_NOT_FOUND', msg, idx);
      if (d.includes('PointOutOfBounds')) throw new EngineError('OUT_OF_BOUNDS', msg, idx);
      if (d.includes('MaximumNodesExceeded') || d.includes('PointDistanceExceeded') || /timeout|time out/i.test(msg)) throw new EngineError('TOO_COMPLEX', msg);
      if (res.status === 404) throw new EngineError('POINT_NOT_FOUND', msg);
      throw new EngineError(res.status < 500 ? 'BAD_REQUEST' : 'UNAVAILABLE', msg);
    }
    return json as T;
  }

  capabilities(): Promise<ReadonlySet<string>> {
    this.caps ??= this.call<{ encoded_values: Record<string, unknown> }>('/info').then((i) => new Set(Object.keys(i.encoded_values)));
    this.caps.catch(() => (this.caps = undefined));
    return this.caps;
  }
  meta(): Promise<EngineMeta> {
    if (!this.metaCache || Date.now() - this.metaCache.at > 60000) this.metaCache = { at: Date.now(), value: this.call<EngineMeta>('/seen/meta') };
    this.metaCache.value.catch(() => (this.metaCache = undefined));
    return this.metaCache.value;
  }

  async route(q: EngineQuery) {
    const caps = await this.capabilities();
    const pts = q.stops.map((s) => s.point);
    const { model, unsupported } = compileGraphHopper(q.cost, q.roundTrip ? pts : [pts[0]!, pts[pts.length - 1]!], caps);
    const forbidU = q.cost.levels.uturns === 'forbid';
    const heavy = q.cost.vehicle && ['truck', 'bus'].includes(q.cost.vehicle.type);
    const geo = q.geometry !== false;
    const body: Record<string, unknown> = {
      profile: heavy ? 'truck' : 'car', points: pts, locale: q.lang, points_encoded: false, custom_model: model,
      elevation: caps.has('average_slope'), instructions: geo, calc_points: geo, details: geo ? DETAILS.filter((d) => d === 'average_speed' || caps.has(d)) : [],
      ...(forbidU ? { u_turn_costs: -1 } : {}),
    };
    const sides = q.stops.map((s) => s.side ?? 'any');
    if (sides.some((s) => s !== 'any')) body.curbsides = sides;
    if (q.stops.some((s) => s.heading !== undefined)) { body.headings = q.stops.map((s) => (s.heading === undefined ? 'NaN' : ((s.heading % 360) + 360) % 360)); body.heading_penalty = 600; }
    if (q.stops.some((s) => s.via)) body.snap_preventions = []; // a dragged point may sit on a bridge on purpose
    if (q.roundTrip) {
      Object.assign(body, { algorithm: 'round_trip', 'round_trip.distance': Math.round(q.roundTrip.meters), 'round_trip.seed': q.roundTrip.seed, 'lm.disable': true, points: [pts[0]] });
      delete body.curbsides;
      if (q.roundTrip.heading !== undefined) body.headings = [q.roundTrip.heading]; else delete body.headings;
    } else if (q.alternatives && q.alternatives > 1 && pts.length === 2 && !body.curbsides) {
      Object.assign(body, { algorithm: 'alternative_route', 'alternative_route.max_paths': q.alternatives, 'alternative_route.max_weight_factor': 1.6, 'alternative_route.max_share_factor': 0.7 });
    }
    const r = await this.call<{ paths: GhPath[] }>('/route', body);
    return { paths: r.paths.map((p) => toPath(p, q.lang)), unsupported };
  }

  async annotate(points: LngLat[], ways: Detail[]): Promise<RoadNode[]> {
    return this.call('/seen/annotate', { points, ways });
  }
  search(q: string, near: LngLat | null, _lang: Lang, limit: number): Promise<Place[]> {
    return this.call(`/seen/search?q=${encodeURIComponent(q)}&limit=${limit}${near ? `&lat=${near[1]}&lon=${near[0]}` : ''}`).then((l) => (l as Record<string, unknown>[]).map(placeOf));
  }
  near(kinds: string[], at: LngLat, radiusM: number): Promise<Place[]> {
    return this.call<Place[]>(`/seen/places?kinds=${encodeURIComponent(kinds.join(','))}&lat=${at[1]}&lon=${at[0]}&radius=${radiusM}`);
  }
  corridor(points: LngLat[], kinds: string[], radius: number): Promise<Place[]> {
    return this.call('/seen/corridor', { points, kinds, radius });
  }
  street(at: LngLat): Promise<Record<string, unknown>> { return this.call(`/seen/street?lat=${at[1]}&lon=${at[0]}`); }
  junction(at: LngLat): Promise<Record<string, unknown>> { return this.call(`/seen/junction?lat=${at[1]}&lon=${at[0]}`); }
}

const placeOf = (p: Record<string, unknown>): Place => ({ id: String(p.id), kind: String(p.kind), name: String(p.name ?? ''), nameAr: String(p.name_ar ?? p.nameAr ?? ''), nameEn: String(p.name_en ?? p.nameEn ?? ''), detail: String(p.detail ?? ''), lat: Number(p.lat), lon: Number(p.lon) });
const xy = (c: [number, number, number?]): LngLat => [c[0], c[1]];
function toPath(p: GhPath, lang: Lang): EnginePath {
  const c = p.points?.coordinates ?? [];
  return {
    points: c.map(xy), elevation: c[0]?.[2] === undefined ? undefined : c.map((x) => x[2] ?? 0),
    distance: p.distance, timeMs: p.time, ascend: p.ascend ?? null, descend: p.descend ?? null,
    instructions: (p.instructions ?? []).map((i) => ({ text: lang === 'ar' ? arabicStep(i.sign, i.street_name ?? '', i.exit_number) : i.text, sign: i.sign, street: i.street_name ?? '', distance: i.distance, timeMs: i.time, from: i.interval[0], to: i.interval[1], exit: i.exit_number })),
    details: p.details ?? {}, waypoints: (p.snapped_waypoints?.coordinates ?? []).map(xy),
  };
}

const EXITS = ['', 'الأول', 'الثاني', 'الثالث', 'الرابع', 'الخامس', 'السادس', 'السابع', 'الثامن'];
/** GraphHopper's Arabic is partly untranslated and says "الشمال" (north) for left, so Arabic steps are worded here. */
export function arabicStep(sign: number, street = '', exit?: number): string {
  const on = street ? ` إلى ${street}` : '';
  switch (sign) {
    case -98: case -8: case 8: return `در للخلف${on}`;
    case -7: return `الزم اليسار${on}`; case 7: return `الزم اليمين${on}`;
    case -3: return `انعطف يسارًا بحدّة${on}`; case 3: return `انعطف يمينًا بحدّة${on}`;
    case -2: return `انعطف يسارًا${on}`; case 2: return `انعطف يمينًا${on}`;
    case -1: return `انعطف يسارًا قليلًا${on}`; case 1: return `انعطف يمينًا قليلًا${on}`;
    case 4: return 'وصلت إلى وجهتك'; case 5: return 'وصلت إلى المحطة';
    case 6: case -6: return exit ? `عند الدوار خذ المخرج ${EXITS[exit] ?? `رقم ${exit}`}${on}` : `ادخل الدوار${on}`;
    default: return street ? `تابع على ${street}` : 'تابع السير';
  }
}
