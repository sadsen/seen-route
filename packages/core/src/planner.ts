import type { Budget, DrivingProfile, Exclusion, LngLat, PlanRequest, PlanResult, PrefId, Relaxation, Route, Stop, Text } from './types.ts';
import { EngineError, type CostPlan, type EnginePath, type EngineQuery, type PlacesProvider, type RoutingEngine } from './providers.ts';
import { analyze, hardViolations, overlap, segments } from './analyze.ts';
import { activeExclusions } from './exclusions.ts';
import { cumulative, lineHitsPolygon, meters } from './geo.ts';
import { DEFAULT_PARAMS, PREF, PREFS } from './prefs.ts';

export function budgetLimitMs(b: Budget, fastestMs: number): number {
  return b.kind === 'none' ? Infinity : b.kind === 'minutes' ? fastestMs + b.value * 60000 : fastestMs * (1 + b.value / 100);
}
/** Avoided things a driver wants to be rid of completely, most important first: when they cannot all be kept out, the last ones give way first. */
const KEEP_OUT: PrefId[] = ['bridges', 'elevatedBridges', 'tunnels', 'motorways', 'tolls', 'ferries', 'flood', 'smallBridges', 'crossings'];
/** Seconds worth one kilometre when things are kept out: nobody drives many kilometres around to save a minute. */
const PER_KM = 90;
const isMiss = (e: unknown) => e instanceof EngineError && (e.code === 'NO_ROUTE' || e.code === 'POINT_NOT_FOUND');
const T = (ar: string, en: string): Text => ({ ar, en });

/** Computes routes for a request. Hard constraints are never relaxed here: when they cannot be met the result says which one is responsible. */
export async function planRoute(engine: RoutingEngine & Partial<PlacesProvider>, req: PlanRequest): Promise<PlanResult> {
  const at = req.departAt ? new Date(req.departAt) : new Date();
  const exclusions = activeExclusions(req.exclusions ?? [], at, req.tzOffsetMin);
  const [meta, caps] = await Promise.all([engine.meta(), engine.capabilities()]);
  const p = req.profile;
  const full: CostPlan = { goal: p.goal, strength: 1, levels: p.levels, params: p.params, unknown: p.unknown, vehicle: req.vehicle, exclusions, hazards: req.hazards ?? [], preferredWays: req.preferredWays, ...(KEEP_OUT.some((id) => p.levels[id] === 'forbid') ? { perKmSec: PER_KM } : {}) };
  const bare: CostPlan = { goal: 'fastest', strength: 0, levels: { closures: p.levels.closures, traffic: p.levels.traffic }, params: DEFAULT_PARAMS, unknown: 'allow', vehicle: req.vehicle, exclusions: [], hazards: full.hazards };
  const query = (cost: CostPlan, extra: Partial<EngineQuery> = {}): EngineQuery => ({ stops: req.stops, cost, lang: req.lang, ...extra });
  const notes: Text[] = [];
  const unavailable = unavailablePrefs(p, caps, req.live);

  if (req.roundTrip) return roundTrip(engine, req, full, meta, unavailable, notes);

  const optional = (q: EngineQuery) => engine.route(q).catch((e) => { if (isMiss(e)) return null; throw e; });
  const [base, first] = await Promise.all([optional(query(bare)), optional(query(full))]);
  const fastest = base?.paths[0] ?? null;
  if (!first) return { status: 'infeasible', routes: [], relaxations: await diagnose(engine, req, full, fastest), unavailable, notes, data: meta };

  const wish = await keepOut(engine, query, full, p, exclusions, first.paths[0]!, caps);

  // How much of the soft preferences fits into the time budget? Bisection on their strength.
  const scaled = async (cost: CostPlan, top: EnginePath, floor: EnginePath, max: number) => {
    let path = floor, strength = 0;
    if (top.timeMs <= max) return { path: top, strength: 1 };
    for (let i = 0, lo = 0, hi = 1; i < 5; i++) {
      const mid = (lo + hi) / 2, r = (await engine.route(query({ ...cost, strength: mid }))).paths[0]!;
      if (r.timeMs <= max) { lo = mid; path = r; strength = mid; } else hi = mid;
    }
    return { path, strength };
  };
  // Keeping things out may cost any amount of time, but the remaining comfort preferences only the budget on top of that.
  if (wish) {
    const floor = (await engine.route(query({ ...wish.cost, strength: 0 }))).paths[0]!;
    const w = await scaled(wish.cost, wish.path, floor, budgetLimitMs(p.budget, floor.timeMs) + 500);
    wish.path = w.path; wish.cost = { ...wish.cost, strength: w.strength };
  }
  let best = wish?.path ?? first.paths[0]!, strength = wish?.cost.strength ?? 1, status: PlanResult['status'] = 'ok';
  const limit = fastest ? budgetLimitMs(p.budget, fastest.timeMs) + 500 : Infinity;
  if (best.timeMs > limit) {
    let hard = (await engine.route(query({ ...full, strength: 0 }))).paths[0]!;
    if (hard.timeMs > limit && full.perKmSec) { const quick = (await engine.route(query({ ...full, perKmSec: undefined, strength: 0 }))).paths[0]!; if (quick.timeMs <= limit) { hard = quick; delete full.perKmSec; } }
    if (hard.timeMs > limit) { status = 'overBudget'; best = hard; strength = 0; }
    else ({ path: best, strength } = await scaled(full, first.paths[0]!, hard, limit));
  }

  const list: { path: EnginePath; role: Route['role'] }[] = [{ path: best, role: 'preferred' }];
  const beyond = wish && wish.path !== best && !alike(wish.path, best, 0.98) ? wish.path : null;
  if (beyond) list[0] = { path: beyond, role: 'full' };
  if (req.alternatives !== false && req.stops.length === 2 && req.stops.every((s) => !s.via)) {
    // alternatives keep the same things out as the route they stand in for, and must be visibly different roads
    const cost = wish ? wish.cost : { ...full, strength }, cap = beyond ? beyond.timeMs * 1.3 : limit;
    const [short, quick, alt] = await Promise.all([wish ? optional(query({ ...cost, goal: 'shortest', strength: 1, levels: onlyBans(cost.levels) })) : null, wish ? optional(query({ ...cost, perKmSec: undefined })) : null, optional(query(cost, { alternatives: 3 }))]);
    for (const path of [...(short?.paths ?? []), ...(quick?.paths ?? []), ...(alt?.paths ?? [])]) if (path.timeMs <= cap && list.length < 4 && list.every((l) => !alike(path, l.path, 0.7)) && !alike(path, best, 0.7)) list.push({ path, role: 'alternative' });
  }
  if (beyond) list.push({ path: best, role: 'preferred' });
  if (fastest) {
    if (!list.some((l) => alike(fastest, l.path, 0.85) && Math.abs(fastest.timeMs - l.path.timeMs) < 120000)) list.push({ path: fastest, role: 'fastest' });
  }
  const routes: Route[] = [];
  for (const [i, l] of list.entries()) {
    const r = await finish(engine, l.path, `r${i}`, l.role, req, fastest, limit, strength, meta.elevation);
    if (l.role !== 'fastest') {
      const broken = brokenConstraints(l.path, p, exclusions);
      if (broken.length) { notes.push(T(`استُبعد مسار لمخالفته: ${broken.join('، ')}`, `A route was discarded because it broke: ${broken.join(', ')}`)); continue; }
    }
    routes.push(r);
  }
  snapNotes(req.stops, best, notes);
  if (!routes.some((r) => r.role === 'preferred')) return { status: 'infeasible', routes, relaxations: await diagnose(engine, req, full, fastest), unavailable, notes, data: meta };
  if (strength < 1 && status === 'ok') notes.push(T('في المسار «ضمن حد الوقت» خُففت التفضيلات المرنة ليبقى ضمن الوقت الإضافي المحدد. القيود الممنوعة لم تتغير.', 'In the “within your time limit” route, soft preferences were relaxed to stay within your extra time. Forbidden items were not touched.'));
  if (status === 'overBudget') notes.push(T('الالتزام بالقيود الممنوعة وحدها يتجاوز الوقت الإضافي الذي حددته.', 'Your forbidden items alone need more extra time than you allowed.'));
  return { status, routes, relaxations: [], unmet: wish?.unmet.length ? wish.unmet : undefined, unavailable, notes, data: meta };
}
const onlyBans = (levels: CostPlan['levels']): CostPlan['levels'] => Object.fromEntries(Object.entries(levels).filter(([, l]) => l === 'forbid'));
/** Same roads for the most part, whichever of the two is longer. */
const alike = (a: EnginePath, b: EnginePath, share: number) => Math.min(overlap(a, b), overlap(b, a)) > share;

/**
 * Applies avoidances to the greatest possible extent: first all of them completely, otherwise as many as the road network allows in order of
 * importance (a small wadi bridge gives way before a flyover does), with as few as possible of the rest.
 */
async function keepOut(engine: RoutingEngine, query: (c: CostPlan) => EngineQuery, full: CostPlan, p: DrivingProfile, exclusions: Exclusion[], soft: EnginePath, caps: ReadonlySet<string>): Promise<{ path: EnginePath; cost: CostPlan; unmet: PrefId[] } | null> {
  const wanted = KEEP_OUT.filter((id) => p.levels[id] === 'avoid' && PREF[id].ev.every((e) => caps.has(e)));
  if (!wanted.length) return null;
  const attempt = async (keep: PrefId[]) => {
    const levels = { ...p.levels, ...Object.fromEntries(keep.map((id) => [id, 'forbid' as const])) };
    const cost: CostPlan = { ...full, levels, minimize: wanted.filter((id) => !keep.includes(id)), perKmSec: PER_KM };
    const path = (await engine.route(query(cost)).catch((e) => { if (isMiss(e)) return null; throw e; }))?.paths[0];
    // a stop that lies on such a road must not be moved to another one
    if (!path || path.waypoints.some((w, i) => soft.waypoints[i] && meters(w, soft.waypoints[i]!) > 150) || brokenConstraints(path, { levels, params: p.params }, exclusions).length) return null;
    return { path, cost };
  };
  const all = await attempt(wanted);
  if (all) return { ...all, unmet: [] };
  let kept: PrefId[] = [], got: Awaited<ReturnType<typeof attempt>> = null;
  for (const id of wanted) { const r = await attempt([...kept, id]); if (r) { kept = [...kept, id]; got = r; } }
  got ??= await attempt([]);
  return got && { ...got, unmet: wanted.filter((id) => !kept.includes(id)) };
}

/** The route to select first. A time budget the user set personally wins; a profile's default budget never hides the route that keeps the wishes. */
export function mainRoute(plan: PlanResult, ownBudget: boolean): Route | undefined {
  return (ownBudget ? undefined : plan.routes.find((r) => r.role === 'full')) ?? plan.routes.find((r) => r.role === 'preferred') ?? undefined;
}

export function unavailablePrefs(p: DrivingProfile, caps: ReadonlySet<string>, live = { weather: false, traffic: false }): PrefId[] {
  return PREFS.filter((d) => {
    if ((p.levels[d.id] ?? 'allow') === 'allow') return false;
    if (d.id === 'weather') return !live.weather;
    if (d.id === 'traffic') return !live.traffic;
    return d.ev.length > 0 && !d.ev.every((e) => caps.has(e));
  }).map((d) => d.id);
}

/** Independent check of the finished geometry against forbidden items. */
export function brokenConstraints(path: EnginePath, p: Pick<DrivingProfile, 'levels' | 'params'>, exclusions: Exclusion[]): string[] {
  const cum = cumulative(path.points), segs = segments(path, cum);
  const out: string[] = hardViolations(segs, p, cum[cum.length - 1]!, cum);
  for (const x of exclusions) if (x.level === 'forbid' && usesExclusion(path, x)) out.push(x.name || x.id);
  return out;
}
export function usesExclusion(path: Pick<EnginePath, 'points' | 'details'>, x: Exclusion): boolean {
  if (x.kind === 'area') return !!x.polygon && lineHitsPolygon(path.points, x.polygon);
  const ways = new Set(x.wayIds ?? []);
  return (path.details.osm_way_id ?? []).some(([a, b, w]) => ways.has(Number(w)) && b > a && (!x.polygon || lineHitsPolygon(path.points.slice(a, b + 1), x.polygon)));
}

function snapNotes(stops: Stop[], path: EnginePath, notes: Text[]) {
  stops.forEach((s, i) => {
    const w = path.waypoints[i];
    const d = w ? Math.round(meters(s.point, w)) : 0;
    if (d > 250) notes.push(T(`أقرب طريق مسموح للنقطة ${i + 1} يبعد ${d} م عنها.`, `The nearest permitted road to stop ${i + 1} is ${d} m away.`));
  });
}

async function finish(engine: RoutingEngine & Partial<PlacesProvider>, path: EnginePath, id: string, role: Route['role'], req: PlanRequest, fastest: EnginePath | null, limit: number, strength: number, elevation: boolean): Promise<Route> {
  const ways = path.details.osm_way_id ?? [];
  const [nodes, fuel] = await Promise.all([
    engine.annotate ? engine.annotate(path.points, ways).catch(() => null) : null,
    engine.corridor && path.distance > 30000 ? engine.corridor(path.points, [req.vehicle?.fuel === 'electric' ? 'charging' : 'fuel'], 400).catch(() => null) : null,
  ]);
  const { analysis, features } = analyze(path, req.profile, nodes, req.vehicle, elevation);
  if (fuel?.length) {
    const marks = [0, ...fuel.map((f) => f.alongM ?? 0), path.distance];
    analysis.metrics.longestFuelGapKm = { value: Math.round(Math.max(...marks.slice(1).map((m, i) => m - marks[i]!)) / 100) / 10, state: 'measured', coverage: null };
  }
  return {
    id, role, points: path.points, elevation: path.elevation, distance: path.distance, timeMs: path.timeMs,
    extraMs: fastest ? path.timeMs - fastest.timeMs : 0, extraM: fastest ? path.distance - fastest.distance : 0, withinBudget: path.timeMs <= limit,
    strength, instructions: path.instructions, features, analysis, details: path.details, ways: [...new Set(ways.map((w) => Number(w[2])))], waypoints: path.waypoints,
  };
}

/** Lifts one hard constraint at a time to find out which of them blocks the trip. Suggestions only: nothing is applied. */
async function diagnose(engine: RoutingEngine, req: PlanRequest, full: CostPlan, fastest: EnginePath | null): Promise<Relaxation[]> {
  const tries: { r: Relaxation; q: EngineQuery }[] = [];
  const q = (cost: CostPlan, stops = req.stops): EngineQuery => ({ stops, cost: { ...cost, strength: 0 }, lang: req.lang, geometry: false });
  for (const d of PREFS) if (full.levels[d.id] === 'forbid' && (d.ev.length || full.hazards.length))
    tries.push({ r: { kind: 'pref', id: d.id, label: PREF[d.id].label }, q: q({ ...full, levels: { ...full.levels, [d.id]: 'avoid' } }) });
  for (const x of full.exclusions) if (x.level === 'forbid') tries.push({ r: { kind: 'exclusion', id: x.id, label: T(x.name, x.name) }, q: q({ ...full, exclusions: full.exclusions.filter((y) => y !== x) }) });
  if (full.unknown === 'forbid') tries.push({ r: { kind: 'unknown', id: 'unknown', label: T('منع الطرق مجهولة البيانات', 'Forbid roads with unknown data') }, q: q({ ...full, unknown: 'avoid' }) });
  if (full.vehicle) tries.push({ r: { kind: 'vehicle', id: full.vehicle.id, label: T(`قيود المركبة (${full.vehicle.name})`, `Vehicle limits (${full.vehicle.name})`) }, q: q({ ...full, vehicle: undefined }) });
  if (req.stops.some((s) => s.side && s.side !== 'any')) tries.push({ r: { kind: 'side', id: 'side', label: T('جهة الوصول', 'Arrival side') }, q: q(full, req.stops.map((s) => ({ ...s, side: 'any' }))) });
  const found = await Promise.all(tries.slice(0, 24).map(async ({ r, q }) => {
    try {
      const path = (await engine.route(q)).paths[0]!;
      return { ...r, extraMs: fastest ? path.timeMs - fastest.timeMs : undefined };
    } catch (e) { if (e instanceof EngineError) return null; throw e; }
  }));
  const ok = found.filter((x): x is NonNullable<typeof x> => !!x);
  if (ok.length || tries.length < 2) return ok;
  return fastest ? [{ kind: 'pref', id: 'all', label: T('أكثر من قيد معًا', 'Several constraints together') }] : [];
}

async function roundTrip(engine: RoutingEngine & Partial<PlacesProvider>, req: PlanRequest, cost: CostPlan, meta: PlanResult['data'], unavailable: PrefId[], notes: Text[]): Promise<PlanResult> {
  const rt = req.roundTrip!, wantM = rt.km ? rt.km * 1000 : null, wantMs = rt.minutes ? rt.minutes * 60000 : null;
  const found: EnginePath[] = [];
  let guess = wantM ?? (wantMs! / 3600000) * 38000;
  if (wantM && wantMs) guess = Math.min(wantM, (wantMs / 3600000) * 60000);
  const err = (p: EnginePath) => Math.max(wantM ? Math.abs(p.distance - wantM) / wantM : 0, wantMs ? Math.abs(p.timeMs - wantMs) / wantMs : 0);
  for (let round = 0; round < 3; round++) {
    const seeds = [0, 1, 2, 3].map((i) => (rt.seed ?? 1) + round * 10 + i);
    const got = await Promise.all(seeds.map((seed) => engine.route({ stops: req.stops.slice(0, 1), cost, lang: req.lang, roundTrip: { meters: Math.max(1500, guess), seed, heading: rt.heading } }).then((r) => r.paths[0]!).catch((e) => { if (e instanceof EngineError && e.code !== 'UNAVAILABLE') return null; throw e; })));
    const ok = got.filter((p): p is EnginePath => !!p && p.distance > 500);
    found.push(...ok);
    if (found.filter((p) => err(p) < 0.2).length >= 2) break;
    const s = ok.sort((a, b) => a.distance - b.distance)[Math.floor(ok.length / 2)];
    if (!s) continue;
    const ratio = Math.min(wantM ? wantM / s.distance : Infinity, wantMs ? wantMs / s.timeMs : Infinity);
    guess *= Math.max(0.4, Math.min(2.5, ratio));
  }
  // prefer trips that fit the wish and do not drive the same road twice
  const score = (p: EnginePath) => err(p) + retrace(p) * 0.5;
  const list = found.filter((p) => !brokenConstraints(p, req.profile, cost.exclusions).length).sort((a, b) => score(a) - score(b)).slice(0, 3);
  if (!list.length) return { status: 'infeasible', routes: [], relaxations: [], unavailable, notes: [...notes, T('تعذر إيجاد جولة دائرية تحقق القيود من هذه النقطة.', 'No round trip satisfies the constraints from here.')], data: meta };
  if (err(list[0]!) > 0.25) notes.push(T('أقرب جولة ممكنة تختلف عن المدة أو المسافة المطلوبة بأكثر من 25%.', 'The closest possible loop differs from the requested time or distance by more than 25%.'));
  const routes = await Promise.all(list.map((p, i) => finish(engine, p, `r${i}`, i ? 'alternative' : 'preferred', req, null, Infinity, 1, meta.elevation)));
  return { status: 'ok', routes, relaxations: [], unavailable, notes, data: meta };
}
/** Share of a loop that is driven on a way already used in the other half. */
function retrace(p: EnginePath): number {
  const seen = new Map<unknown, number>(), cum = cumulative(p.points);
  let again = 0;
  for (const [a, b, w] of p.details.osm_way_id ?? []) { if (seen.has(w)) again += cum[b]! - cum[a]!; seen.set(w, 1); }
  return again / Math.max(1, p.distance);
}

/** Drive back along the outbound road as far as one-way rules permit. */
export async function planReturn(engine: RoutingEngine, req: PlanRequest, outbound: LngLat[]): Promise<{ result: PlanResult; sameRoadShare: number }> {
  const cum = cumulative(outbound), total = cum[cum.length - 1]!;
  const n = Math.min(10, Math.max(1, Math.floor(total / 1500)));
  const marks: LngLat[] = [];
  for (let k = n; k >= 1; k--) { const t = (total * k) / (n + 1); marks.push(outbound[cum.findIndex((c) => c >= t)]!); }
  const ends: Stop[] = [{ point: outbound[outbound.length - 1]! }, { point: outbound[0]! }];
  const stops: Stop[] = [ends[0]!, ...marks.map((point): Stop => ({ point, via: true })), ends[1]!];
  const back = await planRoute(engine, { ...req, stops, profile: { ...req.profile, budget: { kind: 'none' } }, alternatives: false, roundTrip: undefined });
  const pts = back.routes.find((r) => r.role === 'preferred')?.points;
  if (!pts) return { result: await planRoute(engine, { ...req, stops: ends, roundTrip: undefined }), sameRoadShare: 0 };
  // geometric overlap (25 m): the opposite carriageway of a divided road counts as the same road
  const ref = densify(outbound, 20), cell = (p: LngLat) => `${Math.round(p[1] * 2500)},${Math.round(p[0] * 2500)}`, grid = new Set<string>();
  for (const p of ref) for (const dy of [-1, 0, 1]) for (const dx of [-1, 0, 1]) grid.add(`${Math.round(p[1] * 2500) + dy},${Math.round(p[0] * 2500) + dx}`);
  const probe = densify(pts, 20);
  return { result: back, sameRoadShare: probe.filter((p) => grid.has(cell(p))).length / probe.length };
}
function densify(pts: LngLat[], step: number): LngLat[] {
  const out: LngLat[] = [];
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1]!, b = pts[i]!, n = Math.max(1, Math.ceil(meters(a, b) / step));
    for (let k = 0; k < n; k++) out.push([a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n]);
  }
  out.push(pts[pts.length - 1]!);
  return out;
}

/** Best visiting order of the middle stops (first and last stay fixed) from a real time matrix under the user's constraints. */
export async function optimizeStops(engine: RoutingEngine, req: PlanRequest): Promise<{ order: number[]; beforeMs: number; afterMs: number }> {
  const n = req.stops.length, at = req.departAt ? new Date(req.departAt) : new Date();
  const p = req.profile;
  const cost: CostPlan = { goal: p.goal, strength: 1, levels: p.levels, params: p.params, unknown: p.unknown, vehicle: req.vehicle, exclusions: activeExclusions(req.exclusions ?? [], at, req.tzOffsetMin), hazards: req.hazards ?? [] };
  const t: number[][] = Array.from({ length: n }, () => Array<number>(n).fill(Infinity));
  const pairs: [number, number][] = [];
  for (let i = 0; i < n - 1; i++) for (let j = 1; j < n; j++) if (i !== j && !(i === 0 && j === n - 1 && n > 2)) pairs.push([i, j]);
  for (let k = 0; k < pairs.length; k += 8)
    await Promise.all(pairs.slice(k, k + 8).map(async ([i, j]) => {
      try { t[i]![j] = (await engine.route({ stops: [{ point: req.stops[i]!.point }, { point: req.stops[j]!.point }], cost, lang: req.lang, geometry: false })).paths[0]!.timeMs; } catch (e) { if (!isMiss(e)) throw e; }
    }));
  const total = (o: number[]) => o.slice(1).reduce((s, x, i) => s + t[o[i]!]![x]!, 0);
  const start = Array.from({ length: n }, (_, i) => i);
  let best = start, bestT = total(start);
  const mid = start.slice(1, -1);
  if (mid.length <= 7) {
    const go = (rest: number[], acc: number[], sum: number) => {
      if (sum >= bestT) return;
      if (!rest.length) { const o = [...acc, n - 1], v = total(o); if (v < bestT) { bestT = v; best = o; } return; }
      for (const r of rest) go(rest.filter((x) => x !== r), [...acc, r], sum + t[acc[acc.length - 1]!]![r]!);
    };
    go(mid, [0], 0);
  } else {
    for (let improved = true; improved; ) { // 2-opt
      improved = false;
      for (let i = 1; i < n - 2; i++) for (let j = i + 1; j < n - 1; j++) {
        const o = [...best.slice(0, i), ...best.slice(i, j + 1).reverse(), ...best.slice(j + 1)], v = total(o);
        if (v < bestT - 1) { best = o; bestT = v; improved = true; }
      }
    }
  }
  return { order: best, beforeMs: total(start), afterMs: bestT };
}
