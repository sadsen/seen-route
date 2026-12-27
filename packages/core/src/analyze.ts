import type { Analysis, DrivingProfile, FeatureType, LngLat, Metric, PrefId, RouteFeature, Vehicle, Violation } from './types.ts';
import type { EnginePath, RoadNode } from './providers.ts';
import { cumulative } from './geo.ts';
import { PREF, PREFS, type Attrs } from './prefs.ts';

const measured = (value: number, coverage: number | null = 1): Metric => ({ value, state: 'measured', coverage });
const UNKNOWN: Metric = { value: null, state: 'unknown', coverage: null };
/** A count of tagged objects: zero hits is never reported as a real zero. */
const counted = (n: number, whenZero: 'noneRecorded' | 'unknown'): Metric => (n > 0 ? measured(n, null) : { value: null, state: whenZero, coverage: null });
const PAVED = ['PAVED', 'ASPHALT', 'CONCRETE', 'PAVING_STONES', 'COBBLESTONE'];

export interface Segment { from: number; to: number; meters: number; attrs: Attrs }

/** Cuts the route wherever any road property changes. */
export function segments(path: Pick<EnginePath, 'points' | 'details'>, cum = cumulative(path.points)): Segment[] {
  const cuts = new Set<number>([0, path.points.length - 1]);
  const keys = Object.keys(path.details);
  for (const k of keys) for (const [a, b] of path.details[k]!) { cuts.add(a); cuts.add(b); }
  const sorted = [...cuts].sort((a, b) => a - b), cursor = new Map(keys.map((k) => [k, 0]));
  const out: Segment[] = [];
  for (let i = 1; i < sorted.length; i++) {
    const from = sorted[i - 1]!, to = sorted[i]!, attrs: Attrs = {};
    for (const k of keys) {
      const list = path.details[k]!;
      let c = cursor.get(k)!;
      while (c < list.length && list[c]![1] <= from) c++;
      cursor.set(k, c);
      if (list[c] && list[c]![0] <= from) attrs[k] = list[c]![2];
    }
    out.push({ from, to, meters: cum[to]! - cum[from]!, attrs });
  }
  return out;
}

const val = (a: Attrs, k: string) => String(a[k] ?? '').toUpperCase();
const isLeft = (sign: number) => sign === -2 || sign === -3;
const isRight = (sign: number) => sign === 2 || sign === 3;
const isU = (sign: number) => sign === -98 || sign === -8 || sign === 8;

export type ServiceState = 'open' | 'closed' | 'none';
/** Where the highway parts of a route have a service road beside them (facts.state: open, closed or none). Parts the data says nothing about are left out. */
export function serviceRoads(points: LngLat[], segs: Segment[], nodes: RoadNode[] | null, cum: number[]): RouteFeature[] {
  const rows = (nodes ?? []).filter((n) => n.type === 'frontage'); if (!rows.length) return [];
  const big: [number, number][] = [];
  for (const s of segs) {
    if (!['MOTORWAY', 'TRUNK'].includes(val(s.attrs, 'road_class')) || val(s.attrs, 'seen_link') === 'YES') continue;
    const last = big.at(-1); if (last && cum[s.from]! - last[1] < 30) last[1] = cum[s.to]!; else big.push([cum[s.from]!, cum[s.to]!]);
  }
  const out: RouteFeature[] = [];
  for (const [a, b] of big) {
    const on = rows.filter((n) => n.alongM >= a - 5 && n.alongM < b); if (!on.length) continue;
    let runs: { state: string; a: number; b: number }[] = [];
    const put = (state: string, x: number, y: number) => { const l = runs.at(-1); if (l?.state === state) l.b = y; else if (y > x) runs.push({ state, a: x, b: y }); };
    put(/was=(\w+)/.exec(on[0]!.subtype)?.[1] ?? 'none', a, Math.max(a, on[0]!.alongM)); // the route may join between two rows
    on.forEach((n, i) => put(n.subtype.split(';')[0]!, Math.max(a, n.alongM), on[i + 1]?.alongM ?? b));
    const all = runs; runs = [];
    all.forEach((r, i) => put(r.b - r.a < 200 && i > 0 && i < all.length - 1 && all[i - 1]!.state === all[i + 1]!.state ? all[i - 1]!.state : r.state, r.a, r.b));
    for (const r of runs) {
      if (r.b - r.a < 50) continue;
      const at = (m: number) => { const i = cum.findIndex((c) => c >= m); return i < 0 ? cum.length - 1 : i; }, from = at(r.a), to = Math.max(from, at(r.b));
      out.push({ type: 'serviceRoad', from, to, at: points[Math.floor((from + to) / 2)]!, lengthM: Math.round(r.b - r.a), alongM: Math.round(r.a), facts: { state: r.state } });
    }
  }
  return out;
}

export function findFeatures(path: EnginePath, segs: Segment[], nodes: RoadNode[] | null, params: DrivingProfile['params'], cum: number[]): RouteFeature[] {
  const out: RouteFeature[] = [];
  const at = (i: number): LngLat => path.points[Math.min(i, path.points.length - 1)]!;
  const runs = (type: FeatureType, test: (a: Attrs) => boolean, gapM = 25) => {
    let cur: RouteFeature | null = null;
    for (const s of segs) {
      if (!test(s.attrs)) continue;
      if (cur && cum[s.from]! - cum[cur.to]! <= gapM) { cur.to = s.to; cur.lengthM = cum[s.to]! - cum[cur.from]!; }
      else { cur = { type, from: s.from, to: s.to, at: at(Math.floor((s.from + s.to) / 2)), lengthM: s.meters, alongM: cum[s.from]! }; out.push(cur); }
    }
  };
  runs('bridge', (a) => PREF.bridges.isBad!(a, params));
  runs('smallBridge', (a) => PREF.smallBridges.isBad!(a, params));
  runs('crossing', (a) => PREF.crossings.isBad!(a, params));
  runs('tunnel', (a) => val(a, 'road_environment') === 'TUNNEL');
  runs('ferry', (a) => val(a, 'road_environment') === 'FERRY');
  runs('dirt', (a) => PREF.dirt.isBad!(a, params) || PREF.sand.isBad!(a, params));
  runs('unpaved', (a) => PREF.unpaved.isBad!(a, params));
  runs('narrow', (a) => PREF.narrow.isBad!(a, params));
  runs('steep', (a) => PREF.steep.isBad!(a, params), 100);
  runs('flood', (a) => PREF.flood.isBad!(a, params));
  runs('unlit', (a) => val(a, 'seen_lit') === 'NO', 200);
  runs('toll', (a) => PREF.tolls.isBad!(a, params), 500);
  runs('motorway', (a) => PREF.motorways.isBad!(a, params), 500);
  runs('residential', (a) => PREF.residential.isBad!(a, params), 100);
  segs.forEach((s, i) => {
    const p = segs[i - 1];
    if (p && val(p.attrs, 'seen_link') === 'YES' && val(s.attrs, 'seen_link') === 'NO' && ['MOTORWAY', 'TRUNK', 'PRIMARY'].includes(val(s.attrs, 'road_class')))
      out.push({ type: 'merge', from: s.from, to: s.from, at: at(s.from), lengthM: 0, alongM: cum[s.from]! });
  });
  const uturnRuns = out.length;
  runs('uturn', (a) => val(a, 'seen_uturn') === 'YES');
  const connectors = out.slice(uturnRuns);
  for (const ins of path.instructions) {
    const f = (type: FeatureType, label?: string) => out.push({ type, from: ins.from, to: ins.from, at: at(ins.from), lengthM: 0, alongM: cum[ins.from]!, label });
    const nearConnector = connectors.some((c) => Math.abs(cum[ins.from]! - c.alongM) < 80);
    if (ins.sign === 6) f('roundabout', ins.exit ? String(ins.exit) : undefined);
    else if (isU(ins.sign) && !nearConnector) f('uturn', ins.street);
    else if (!nearConnector && isLeft(ins.sign)) { f('left', ins.street); f('turn', ins.street); }
    else if (!nearConnector && isRight(ins.sign)) f('turn', ins.street);
  }
  // point features from the database; one junction usually carries several signal nodes, so nearby ones count once
  let lastSignal = -1e9, lastBump = -1e9;
  for (const n of nodes ?? []) {
    const add = (type: FeatureType) => {
      let i = cum.findIndex((c) => c >= n.alongM); if (i < 0) i = cum.length - 1;
      out.push({ type, from: i, to: i, at: [n.lon, n.lat], lengthM: 0, alongM: n.alongM, label: n.subtype || undefined });
    };
    if (n.type === 'signal') { if (n.alongM - lastSignal > 60) add('signal'); lastSignal = n.alongM; }
    else if (n.type === 'bump') { if (n.alongM - lastBump > 8) add('bump'); lastBump = n.alongM; }
    else if (n.type === 'barrier') add('barrier');
  }
  // recorded facts of bridges and tunnels; a run made of several map parts takes them from its longest part
  const isSmall = (s: string) => /(^|;)small=1/.test(s);
  for (const n of nodes ?? []) {
    if (n.type !== 'bridge' && n.type !== 'tunnel') continue;
    const type = n.type === 'tunnel' ? 'tunnel' : /(^|;)cross=1/.test(n.subtype) ? 'crossing' : isSmall(n.subtype) ? 'smallBridge' : 'bridge';
    const f = out.find((x) => x.type === type && n.alongM >= x.alongM - 5 && n.alongM <= x.alongM + x.lengthM + 5); if (!f) continue;
    const facts = Object.fromEntries(n.subtype.split(';').map((x) => [x.slice(0, x.indexOf('=')), x.slice(x.indexOf('=') + 1)]).filter(([k]) => k));
    if (!f.facts || Number(facts.len) > Number(f.facts.len)) { f.facts = facts; f.label = facts.name || undefined; }
  }
  out.push(...serviceRoads(path.points, segs, nodes, cum));
  return out.sort((a, b) => a.alongM - b.alongM);
}

/** Fuel (L or kWh): consumption at 80 km/h scaled by speed, plus the energy of climbing. An estimate, not a measurement. */
export function fuelEstimate(segs: Segment[], ascendM: number | null, v: Vehicle, stops: number): number {
  let use = 0;
  for (const s of segs) {
    const kmh = Math.max(15, Number(s.attrs.average_speed) || 50);
    const factor = kmh < 50 ? 1 + (50 - kmh) * 0.012 : kmh <= 90 ? 1 - (kmh < 80 ? 0 : 0.03) : 1 + ((kmh - 90) / 50) ** 1.5 * 0.45;
    use += (s.meters / 100000) * v.per100 * factor;
  }
  const electric = v.fuel === 'electric';
  const joulesPerUnit = electric ? 3.6e6 * 0.85 : 34e6 * 0.3;
  use += ((ascendM ?? 0) * v.weightT * 1000 * 9.81 * (electric ? 0.4 : 0.75)) / joulesPerUnit;
  use += (stops * 0.5 * v.weightT * 1000 * 14 ** 2 * (electric ? 0.4 : 1)) / joulesPerUnit; // stop & restart from 50 km/h
  return use;
}

/** 0 (trivial) .. 100. Documented in docs/ALGORITHMS.md. */
export function complexityScore(c: { turns: number; lefts: number; uturns: number; roundabouts: number; merges: number; signals: number; km: number }): number {
  const load = c.turns + 0.5 * c.lefts + 2 * c.uturns + 1.5 * c.roundabouts + 1.5 * c.merges + 0.3 * c.signals;
  const density = load / Math.max(1, Math.sqrt(c.km));
  return Math.round(100 * (1 - Math.exp(-density / 6)));
}

export function analyze(path: EnginePath, profile: DrivingProfile, nodes: RoadNode[] | null, vehicle?: Vehicle, elevationAvailable = false): { analysis: Analysis; features: RouteFeature[]; segs: Segment[] } {
  const cum = cumulative(path.points), total = Math.max(1, cum[cum.length - 1] ?? 0);
  const segs = segments(path, cum), features = findFeatures(path, segs, nodes, profile.params, cum);
  const count = (t: FeatureType) => features.filter((f) => f.type === t).length;
  const len = (test: (a: Attrs) => boolean) => segs.reduce((n, s) => n + (test(s.attrs) ? s.meters : 0), 0);
  const share = (known: number, part: number): Metric => (known < 1 ? { ...UNKNOWN, coverage: 0 } : measured(Math.round((1000 * part) / known) / 10, known / total));
  const surfaceKnown = len((a) => !PREF.unpaved.isUnknown!(a, profile.params));
  const widthKnown = len((a) => Number(a.seen_width) > 0), litKnown = len((a) => ['YES', 'NO'].includes(val(a, 'seen_lit')));
  const tunnels = features.filter((f) => f.type === 'tunnel');
  const slopes = segs.map((s) => Math.abs(Number(s.attrs.average_slope))).filter(Number.isFinite);
  const c = { turns: count('turn'), lefts: count('left'), uturns: count('uturn'), roundabouts: count('roundabout'), merges: count('merge'), signals: count('signal'), km: total / 1000 };

  const classes: Record<string, number> = {};
  for (const s of segs) { const k = String(s.attrs.road_class ?? 'other').toLowerCase(); classes[k] = (classes[k] ?? 0) + s.meters / total; }

  // match with the profile
  const violations: Violation[] = [], unknowns: Analysis['unknowns'] = [];
  let weightSum = 0, scoreSum = 0, confSum = 0;
  const ends = 900;
  for (const d of PREFS) {
    const level = profile.levels[d.id] ?? 'allow';
    if (level === 'allow' || !d.ev.length || (d.id === 'steep' && !elevationAvailable)) continue;
    const structure = !!d.enter && !!d.soft; // bridges and tunnels: each single one matters, however short it is
    const w = level === 'forbid' || structure ? 3 : 1;
    let bad = 0, unk = 0, hits = 0, prevBad = false;
    for (const s of segs) {
      const mid = (cum[s.from]! + cum[s.to]!) / 2;
      if (d.exemptEnds && (mid < ends || mid > total - ends)) continue;
      const b = d.isBad?.(s.attrs, profile.params) ?? false;
      if (b) { bad += s.meters; if (!prevBad) hits++; }
      else if (d.isUnknown?.(s.attrs, profile.params)) unk += s.meters;
      prevBad = b;
    }
    if (d.turn && d.feature) hits += features.filter((f) => f.type === d.feature).length;
    const countBased = !!d.addSec && !d.soft || !!d.turn;
    const exposure = structure ? (hits ? Math.min(1, 0.4 + 0.15 * hits) : 0) : countBased ? Math.min(1, hits / Math.max(4, c.km)) : Math.min(1, Math.sqrt(bad / total));
    if (bad > 0 || hits > 0) violations.push({ pref: d.id, meters: Math.round(bad), count: hits });
    if (unk > 0) unknowns.push({ pref: d.id, share: Math.min(1, unk / total) });
    weightSum += w; scoreSum += w * (1 - exposure); confSum += w * (1 - Math.min(1, unk / total));
  }
  const hasVehicle = !!vehicle && segs.length > 0;
  const limitsKnown = len((a) => [a.max_height, a.max_width, a.max_weight].some((x) => typeof x === 'number' && Number.isFinite(x)));
  const analysis: Analysis = {
    metrics: {
      bridges: counted(count('bridge'), 'noneRecorded'),
      smallBridges: counted(count('smallBridge'), 'noneRecorded'),
      crossings: counted(count('crossing'), 'noneRecorded'),
      tunnels: counted(tunnels.length, 'noneRecorded'),
      tunnelLengthM: tunnels.length ? measured(Math.round(tunnels.reduce((n, t) => n + t.lengthM, 0)), null) : { value: null, state: 'noneRecorded', coverage: null },
      bumps: nodes ? counted(count('bump'), 'unknown') : UNKNOWN,
      roundabouts: counted(c.roundabouts, 'noneRecorded'),
      signals: nodes ? counted(c.signals, 'noneRecorded') : UNKNOWN,
      turns: measured(c.turns), lefts: measured(c.lefts), uturns: measured(c.uturns), merges: measured(c.merges),
      pavedPct: share(surfaceKnown, len((a) => PAVED.includes(val(a, 'surface')) || (val(a, 'surface') === 'MISSING' && val(a, 'track_type') === 'GRADE1'))),
      dirtPct: share(surfaceKnown, len((a) => PREF.dirt.isBad!(a, profile.params) || PREF.sand.isBad!(a, profile.params))),
      narrowPct: share(widthKnown, len((a) => PREF.narrow.isBad!(a, profile.params))),
      litPct: share(litKnown, len((a) => val(a, 'seen_lit') === 'YES')),
      ascendM: elevationAvailable && path.ascend !== null ? measured(Math.round(path.ascend)) : UNKNOWN,
      descendM: elevationAvailable && path.descend !== null ? measured(Math.round(path.descend)) : UNKNOWN,
      maxSlopePct: elevationAvailable && slopes.length ? measured(Math.round(Math.max(...slopes) * 10) / 10) : UNKNOWN,
      fuelUse: vehicle ? measured(Math.round(fuelEstimate(segs, elevationAvailable ? path.ascend : null, vehicle, c.signals * 0.5 + c.uturns) * 100) / 100, null) : UNKNOWN,
      longestFuelGapKm: UNKNOWN,
    },
    roadClasses: classes, complexity: complexityScore(c),
    match: weightSum ? Math.round((100 * scoreSum) / weightSum) : 100,
    matchConfidence: weightSum ? Math.round((100 * confSum) / weightSum) : 100,
    unknowns, violations, vehicleDataShare: hasVehicle ? limitsKnown / total : null,
  };
  return { analysis, features, segs };
}

/** Hard constraints that a finished route breaks. The engine must return none; checked independently of it. */
export function hardViolations(segs: Segment[], profile: Pick<DrivingProfile, 'levels' | 'params'>, totalM: number, cum: number[]): PrefId[] {
  return PREFS.filter((d) => profile.levels[d.id] === 'forbid' && d.isBad && segs.some((s) => {
    if (s.meters < 1) return false;
    if (d.exemptEnds && (cum[s.to]! < 1200 || cum[s.from]! > totalM - 1200)) return false;
    return d.isBad!(s.attrs, profile.params);
  })).map((d) => d.id);
}
/** Share of a route (by length) that runs on the ways of another route. */
export function overlap(a: EnginePath, b: EnginePath): number {
  const ways = new Set((b.details.osm_way_id ?? []).map((d) => d[2])), cum = cumulative(a.points);
  let same = 0;
  for (const [f, t, w] of a.details.osm_way_id ?? []) if (ways.has(w)) same += cum[t]! - cum[f]!;
  return same / Math.max(1, cum[cum.length - 1]!);
}
