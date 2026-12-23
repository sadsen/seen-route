import type { Budget, DrivingProfile, Exclusion, LngLat, PlanRequest, PrefId, Stop, Vehicle } from './types.ts';
import { DEFAULT_PARAMS, PREF } from './prefs.ts';

export class ValidationError extends Error {}
type Obj = Record<string, unknown>;
const fail = (m: string): never => { throw new ValidationError(m); };
export const obj = (x: unknown, n: string): Obj => (x && typeof x === 'object' && !Array.isArray(x) ? (x as Obj) : fail(`${n} must be an object`));
export const str = (x: unknown, n: string, max = 200): string => (typeof x === 'string' && x.length <= max ? x : fail(`${n} must be a string up to ${max} characters`));
export const number = (x: unknown, n: string, min: number, max: number): number => (typeof x === 'number' && x >= min && x <= max ? x : fail(`${n} must be a number between ${min} and ${max}`));
export const oneOf = <T extends string>(x: unknown, n: string, v: readonly T[]): T => (v.includes(x as T) ? (x as T) : fail(`${n} must be one of ${v.join(', ')}`));
const arr = (x: unknown, n: string, max: number): unknown[] => (Array.isArray(x) && x.length <= max ? x : fail(`${n} must be a list of at most ${max}`));
export function point(x: unknown, n: string): LngLat {
  const a = arr(x, n, 2);
  return [number(a[0], `${n}[0]`, -180, 180), number(a[1], `${n}[1]`, -90, 90)];
}
const ways = (x: unknown, n: string) => (x === undefined ? undefined : arr(x, n, 3000).map((w) => Math.trunc(number(w, n, 1, 2 ** 31 - 1))));
export const ring = (x: unknown, n: string) => { const r = arr(x, n, 400).map((p, i) => point(p, `${n}[${i}]`)); return r.length >= 3 ? r : fail(`${n} needs 3 points`); };
const iso = (x: unknown, n: string) => (Number.isFinite(Date.parse(str(x, n, 40))) ? (x as string) : fail(`${n} must be a date`));

function budget(x: unknown): Budget {
  const o = obj(x, 'budget'), kind = oneOf(o.kind, 'budget.kind', ['none', 'minutes', 'percent'] as const);
  return kind === 'none' ? { kind } : { kind, value: number(o.value, 'budget.value', 0, 1000) };
}
export function profile(x: unknown): DrivingProfile {
  const o = obj(x, 'profile'), levels: DrivingProfile['levels'] = {};
  for (const [k, v] of Object.entries(obj(o.levels ?? {}, 'levels'))) { if (!(k in PREF)) fail(`unknown preference ${k.slice(0, 40)}`); levels[k as PrefId] = oneOf(v, `levels.${k}`, ['allow', 'avoid', 'forbid'] as const); }
  const p = { ...DEFAULT_PARAMS, ...obj(o.params ?? {}, 'params') } as unknown as Obj;
  const name = obj(o.name ?? { ar: '', en: '' }, 'name');
  return {
    id: str(o.id ?? 'custom', 'profile.id', 80), name: { ar: str(name.ar ?? '', 'name.ar'), en: str(name.en ?? '', 'name.en') }, builtin: o.builtin === true, levels,
    goal: oneOf(o.goal, 'goal', ['fastest', 'shortest', 'comfort', 'simple', 'eco', 'scenic', 'vehicle'] as const),
    unknown: oneOf(o.unknown ?? 'allow', 'unknown', ['allow', 'avoid', 'forbid'] as const), budget: budget(o.budget ?? { kind: 'none' }),
    params: { narrowWidthM: number(p.narrowWidthM, 'narrowWidthM', 1, 20), steepPercent: number(p.steepPercent, 'steepPercent', 1, 30), remoteKm: number(p.remoteKm, 'remoteKm', 1, 62), fuelKm: number(p.fuelKm, 'fuelKm', 1, 62), speedMin: number(p.speedMin, 'speedMin', 0, 140), speedMax: number(p.speedMax, 'speedMax', 10, 160) },
  };
}
export function vehicle(x: unknown): Vehicle {
  const o = obj(x, 'vehicle');
  return {
    id: str(o.id, 'vehicle.id', 80), name: str(o.name, 'vehicle.name', 80), type: oneOf(o.type, 'vehicle.type', ['car', 'suv', 'sport', 'van', 'truck', 'caravan', 'motorcycle', 'bus'] as const),
    lengthM: number(o.lengthM, 'lengthM', 0.5, 40), widthM: number(o.widthM, 'widthM', 0.4, 6), heightM: number(o.heightM, 'heightM', 0.5, 8), weightT: number(o.weightT, 'weightT', 0.05, 150),
    fuel: oneOf(o.fuel, 'fuel', ['petrol91', 'petrol95', 'diesel', 'electric', 'hybrid'] as const), tankL: number(o.tankL, 'tankL', 1, 3000), per100: number(o.per100, 'per100', 0.5, 150),
    ...(o.rangeKm == null ? {} : { rangeKm: number(o.rangeKm, 'rangeKm', 0, 5000) }),
  };
}
export function exclusion(x: unknown): Exclusion {
  const o = obj(x, 'exclusion'), s = o.schedule == null ? undefined : obj(o.schedule, 'schedule');
  const hm = (v: unknown) => (/^([01]\d|2[0-3]):[0-5]\d$/.test(str(v, 'time', 5)) ? (v as string) : fail('time must be HH:MM'));
  const e: Exclusion = {
    id: str(o.id, 'exclusion.id', 80), kind: oneOf(o.kind, 'kind', ['street', 'segment', 'junction', 'area'] as const), name: str(o.name ?? '', 'name'), level: oneOf(o.level, 'level', ['avoid', 'forbid'] as const),
    enabled: o.enabled !== false, permanent: o.permanent === true, createdAt: str(o.createdAt ?? '', 'createdAt', 40), wayIds: ways(o.wayIds, 'wayIds'),
    ...(o.polygon == null ? {} : { polygon: ring(o.polygon, 'polygon') }), ...(o.expiresAt == null ? {} : { expiresAt: iso(o.expiresAt, 'expiresAt') }),
    ...(s ? { schedule: { days: arr(s.days, 'days', 7).map((d) => Math.trunc(number(d, 'day', 0, 6))), from: hm(s.from), to: hm(s.to) } } : {}),
  };
  if (e.kind === 'area' ? !e.polygon : !e.wayIds?.length) fail('exclusion has no geometry');
  if (e.kind !== 'area' && e.kind !== 'street' && !e.polygon) fail('exclusion needs a polygon');
  return e;
}
export function planRequest(x: unknown): PlanRequest {
  const o = obj(x, 'request');
  const stops = arr(o.stops, 'stops', 30).map((v, i): Stop => {
    const s = obj(v, `stops[${i}]`);
    return { point: point(s.point, `stops[${i}].point`), name: s.name == null ? undefined : str(s.name, 'name'), via: s.via === true, side: oneOf(s.side ?? 'any', 'side', ['any', 'right', 'left'] as const), ...(s.heading == null ? {} : { heading: number(s.heading, 'heading', 0, 360) }) };
  });
  const rt = o.roundTrip == null ? undefined : obj(o.roundTrip, 'roundTrip');
  if (stops.length < (rt ? 1 : 2)) fail('not enough stops');
  const n = (v: unknown, name: string, a: number, b: number) => (v == null ? undefined : number(v, name, a, b));
  const roundTrip = rt && { minutes: n(rt.minutes, 'minutes', 5, 720), km: n(rt.km, 'km', 1, 500), heading: n(rt.heading, 'heading', 0, 360), seed: n(rt.seed, 'seed', 0, 1e6) };
  if (roundTrip && !roundTrip.km && !roundTrip.minutes) fail('roundTrip needs minutes or km');
  return {
    stops, profile: profile(o.profile), vehicle: o.vehicle == null ? undefined : vehicle(o.vehicle), exclusions: arr(o.exclusions ?? [], 'exclusions', 200).map(exclusion), preferredWays: ways(o.preferredWays, 'preferredWays'),
    departAt: o.departAt == null ? undefined : iso(o.departAt, 'departAt'), tzOffsetMin: n(o.tzOffsetMin, 'tzOffsetMin', -720, 840), lang: oneOf(o.lang ?? 'ar', 'lang', ['ar', 'en'] as const), alternatives: o.alternatives !== false, roundTrip,
  };
}
