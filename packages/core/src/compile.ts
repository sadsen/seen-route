import type { CostPlan } from './providers.ts';
import type { LngLat, PrefId, Vehicle } from './types.ts';
import { circle } from './geo.ts';
import { PREF, PREFS } from './prefs.ts';

export interface Statement { if?: string; else_if?: string; else?: string; multiply_by?: string; limit_to?: string; add?: string }
export interface CustomModel {
  distance_influence?: number;
  priority: Statement[];
  speed: Statement[];
  turn_penalty: Statement[];
  areas: { type: 'FeatureCollection'; features: { type: 'Feature'; id: string; properties: object; geometry: { type: 'Polygon'; coordinates: LngLat[][] } }[] };
}
/** Locality rules (e.g. "no neighbourhood streets") are suspended this close to the first and last stop. */
export const END_EXEMPT_M = 900;

const GOAL_PREFS: Partial<Record<CostPlan['goal'], Partial<Record<PrefId, number>>>> = {
  comfort: { bumps: 0.6, turns: 0.5, unpaved: 0.7, rough: 0.8, curvy: 0.4, uturns: 0.6, merges: 0.4, narrow: 0.5 },
  simple: { turns: 1.6, merges: 1, roundabouts: 1, uturns: 1.2, hardLefts: 0.8 },
  eco: { signals: 0.6, turns: 0.3, steep: 0.5, bumps: 0.3 },
  scenic: { motorways: 0.7 },
  vehicle: { turns: 0.5, uturns: 1.5, residential: 0.8, narrow: 1, rough: 1, unpaved: 0.6 },
};

/**
 * Turns a provider-neutral cost plan into a GraphHopper custom model.
 * strength (0..1) scales every soft cost; hard constraints never depend on it.
 * Every statement only lowers priority/speed or adds cost, which keeps landmark (LM) routing exact.
 */
export function compileGraphHopper(plan: CostPlan, ends: LngLat[], supported: ReadonlySet<string>): { model: CustomModel; unsupported: PrefId[] } {
  const m: CustomModel = { priority: [], speed: [], turn_penalty: [], areas: { type: 'FeatureCollection', features: [] } };
  const unsupported = new Set<PrefId>();
  const strength = Math.max(0, Math.min(1, plan.strength)), s = strength;
  const f = (n: number) => String(Math.round(n * 10000) / 10000);
  const area = (id: string, ring: LngLat[]) => {
    m.areas.features.push({ type: 'Feature', id, properties: {}, geometry: { type: 'Polygon', coordinates: [closed(ring)] } });
    return `in_${id}`;
  };
  let endCond: string | null = null;
  const notAtEnds = () => (endCond ??= ends.map((p, i) => `!${area(`end${i}`, circle(p, END_EXEMPT_M, 24))}`).join(' && '));

  const soft = (id: PrefId, weight: number, s = strength) => {
    const d = PREF[id];
    if (weight * s <= 0 || !d.ev.length) return;
    const where = (c: string) => (d.exemptEnds && ends.length ? `(${c}) && ${notAtEnds()}` : c);
    if (d.soft && d.bad) m.priority.push({ if: where(d.bad(plan.params)), multiply_by: f(Math.max(0.02, d.soft ** (weight * s))) });
    if (d.addSec && d.enter) m.turn_penalty.push({ if: d.enter, add: f(d.addSec * weight * s) });
    if (d.addSec && d.turn) m.turn_penalty.push({ if: d.turn, add: f(d.addSec * weight * s) });
  };

  // 1. user preferences
  for (const d of PREFS) {
    const level = plan.levels[d.id] ?? 'allow';
    if (level === 'allow' || !d.ev.length) continue;
    if (!d.ev.every((e) => supported.has(e))) { unsupported.add(d.id); continue; }
    const where = (c: string) => (d.exemptEnds && ends.length ? `(${c}) && ${notAtEnds()}` : c);
    if (level === 'forbid') {
      if (d.bad) m.priority.push({ if: where(d.bad(plan.params)), multiply_by: '0' });
      if (d.turn) m.turn_penalty.push({ if: d.turn, add: 'Infinity' });
    } else if (plan.minimize?.includes(d.id)) soft(d.id, 4, 1); // independent of strength
      else soft(d.id, 1);
    if (d.unknown && plan.unknown !== 'allow') {
      const hard = plan.unknown === 'forbid' && level === 'forbid';
      if (hard) m.priority.push({ if: where(d.unknown(plan.params)), multiply_by: '0' });
      else if (s > 0) m.priority.push({ if: where(d.unknown(plan.params)), multiply_by: f(0.7 ** s) });
    }
  }

  if (plan.perKmSec) m.distance_influence = plan.perKmSec;
  // 2. overall goal
  for (const [id, w] of Object.entries(GOAL_PREFS[plan.goal] ?? {}) as [PrefId, number][])
    if ((plan.levels[id] ?? 'allow') === 'allow' && PREF[id].ev.every((e) => supported.has(e))) soft(id, w);
  if (s > 0) {
    if (plan.goal === 'shortest') m.distance_influence = Math.max(plan.perKmSec ?? 0, Math.round(10 + 3000 * s));
    if (plan.goal === 'eco') {
      m.distance_influence = Math.max(plan.perKmSec ?? 0, Math.round(10 + 60 * s));
      m.priority.push({ if: 'car_average_speed > 110', multiply_by: f(0.7 ** s) }, { else_if: 'car_average_speed > 95', multiply_by: f(0.85 ** s) });
    }
    if (plan.goal === 'scenic' && supported.has('seen_scenic')) {
      m.priority.push({ if: 'seen_scenic != YES', multiply_by: f(0.5 ** s) });
      if (supported.has('curvature')) m.priority.push({ if: 'curvature > 0.97', multiply_by: f(0.85 ** s) });
    }
  }

  // 3. legal and physical limits of the vehicle: always hard
  if (plan.vehicle) vehicleRules(plan.vehicle, m, supported);

  // 4. exclusions and live hazards
  plan.exclusions.forEach((x, i) => {
    const ways = wayCondition(x.wayIds);
    const inside = x.polygon && x.polygon.length >= 3 ? area(`x${i}`, x.polygon) : null;
    const cond = x.kind === 'area' ? inside : inside && ways ? `${inside} && (${ways})` : ways;
    if (!cond) return;
    if (x.level === 'forbid') m.priority.push({ if: cond, multiply_by: '0' });
    else if (s > 0) m.priority.push({ if: cond, multiply_by: f(0.1 ** s) });
  });
  const HAZARD: Record<string, PrefId> = { closure: 'closures', works: 'works', flood: 'flood', weather: 'weather', congestion: 'traffic' };
  plan.hazards.forEach((h, i) => {
    const level = plan.levels[HAZARD[h.kind]!] ?? 'allow';
    if (level === 'allow') return;
    const inside = area(`h${i}`, h.polygon), ways = wayCondition(h.wayIds);
    const cond = ways ? `${inside} && (${ways})` : inside;
    if (h.speedFactor && h.speedFactor < 1) m.speed.push({ if: cond, multiply_by: f(Math.max(0.05, h.speedFactor)) });
    if (level === 'forbid') m.priority.push({ if: cond, multiply_by: '0' });
    else if (s > 0 && h.kind !== 'congestion') m.priority.push({ if: cond, multiply_by: f(0.1 ** s) });
  });

  // 5. roads the user likes: everything else becomes slightly more expensive
  const liked = wayCondition(plan.preferredWays);
  if (liked && s > 0) m.priority.push({ if: liked, multiply_by: '1' }, { else: '', multiply_by: f(0.7 ** s) });
  return { model: m, unsupported: [...unsupported] };
}

function vehicleRules(v: Vehicle, m: CustomModel, supported: ReadonlySet<string>) {
  const lim: [string, number][] = [['max_height', v.heightM], ['max_width', v.widthM], ['max_length', v.lengthM]];
  for (const [ev, value] of lim) if (supported.has(ev) && value > 0) m.priority.push({ if: `${ev} < ${value}`, multiply_by: '0' });
  if (supported.has('max_weight') && v.weightT > 0) m.priority.push({ if: `max_weight < ${v.weightT}`, multiply_by: '0' });
}
function wayCondition(ids?: number[]): string | null {
  return ids?.length ? ids.slice(0, 1500).map((id) => `osm_way_id == ${Math.trunc(id)}`).join(' || ') : null;
}
function closed(ring: LngLat[]): LngLat[] {
  const a = ring[0]!, b = ring[ring.length - 1]!;
  return a[0] === b[0] && a[1] === b[1] ? ring : [...ring, a];
}
