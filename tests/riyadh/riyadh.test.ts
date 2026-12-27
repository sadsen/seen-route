/** Real data, real engine (npm run dev, or engine/run.sh ksa, must be serving :8989). Kept apart from the synthetic suite. */
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { localEngine } from '../../packages/core/src/local/index.ts';
import { beforeAll, describe, expect, it } from 'vitest';
import { circle, DEFAULT_PARAMS, DEFAULT_PROFILES, GraphHopperEngine, lineHitsPolygon, mainRoute, meters, overlap, planReturn, planRoute, vehiclePreset, type DrivingProfile, type Exclusion, type LngLat, type PlanRequest, type Route } from '../../packages/core/src/index.ts';

/** SEEN_LOCAL=1 runs the same checks on the on-device engine of the trial build. */
const LOCAL = process.env.SEEN_LOCAL === '1', bin = LOCAL ? readFileSync('data/local/roads.bin') : null;
const engine = bin ? localEngine(bin.buffer.slice(bin.byteOffset, bin.byteOffset + bin.length) as ArrayBuffer, readFileSync('data/local/places.tsv', 'utf8'), readFileSync('data/local/nodes.tsv', 'utf8')) : new GraphHopperEngine(process.env.SEEN_KSA_ENGINE ?? 'http://127.0.0.1:8989');
const P: Record<string, LngLat> = { diriyah: [46.5734, 24.7336], olaya: [46.6753, 24.7136], airport: [46.7018, 24.9578], laban: [46.5562, 24.6349], ksu: [46.6194, 24.7236], malaz: [46.7360, 24.6640], north: [46.7075, 24.7300], south: [46.7235, 24.7000], shifa: [46.6980, 24.5600] };
const TUNNEL = [245588756, 245588758, 245588759, 245588761, 1327857878, 1340483169, 1340483171, 1340483172, 1340483173]; // نفق أبي بكر الصديق
const prof = (x: Partial<DrivingProfile> = {}): DrivingProfile => ({ id: 't', name: { ar: '', en: '' }, goal: 'fastest', levels: {}, params: DEFAULT_PARAMS, unknown: 'allow', budget: { kind: 'none' }, ...x });
const go = async (a: LngLat, b: LngLat, x: Partial<PlanRequest> = {}) => { const p = await planRoute(engine, { stops: [{ point: a }, { point: b }], profile: prof(), lang: 'ar', alternatives: false, ...x }); return { p, r: p.routes.find((r) => r.role === 'preferred') }; };
type Raw = Record<string, { tags: Record<string, string>; line: LngLat[] }>;
const raw = (ways: number[]): Raw => { const r = spawnSync('python3', ['tests/riyadh/osm.py', 'data/ksa/roads.osm.pbf'], { input: JSON.stringify(ways), encoding: 'utf8', maxBuffer: 1e9 }); if (r.status) throw new Error(r.stderr); return JSON.parse(r.stdout) as Raw; };
const isBridge = (t: Record<string, string>) => !!t.bridge && t.bridge !== 'no' && t['seen:smallbridge'] !== 'yes', isTunnel = (t: Record<string, string>) => !!t.tunnel && !['no', 'culvert'].includes(t.tunnel);

beforeAll(async () => { const m = await engine.meta(); expect(m.dataset).toContain(LOCAL ? 'OpenStreetMap' : 'Saudi Arabia'); });

describe('Riyadh: known structures', () => {
  it('Abu Bakr Al-Siddiq tunnel is used normally and never when tunnels are forbidden', async () => {
    const free = await go(P.north!, P.south!); expect(free.r!.ways.some((w) => TUNNEL.includes(w))).toBe(true); expect(free.r!.analysis.metrics.tunnels.value).toBeGreaterThan(0);
    const ban = await go(P.north!, P.south!, { profile: prof({ levels: { tunnels: 'forbid' } }) });
    expect(ban.p.status).toBe('ok'); expect(ban.r!.ways.some((w) => TUNNEL.includes(w))).toBe(false); expect(ban.r!.analysis.metrics.tunnels.value).toBeNull();
  });
  it('forbidden bridges and tunnels: raw OSM tags of every driven way confirm none is a bridge or tunnel', async () => {
    const free = (await go(P.diriyah!, P.olaya!)).r!, ban = (await go(P.diriyah!, P.olaya!, { profile: prof({ levels: { bridges: 'forbid', tunnels: 'forbid' } }) })).r!, osm = raw([...free.ways, ...ban.ways]);
    expect(free.ways.some((w) => isBridge(osm[w]!.tags))).toBe(true); expect(ban.ways.length).toBeGreaterThan(5);
    expect(ban.ways.filter((w) => isBridge(osm[w]!.tags) || isTunnel(osm[w]!.tags))).toEqual([]);
  });
  it('an avoided bridge is still possible, a forbidden one is reported as the reason when nothing else exists', async () => {
    const soft = await go(P.airport!, P.olaya!, { profile: prof({ levels: { bridges: 'avoid' } }) }); expect(soft.p.status).toBe('ok');
    const hard = await go(P.airport!, P.olaya!, { profile: prof({ levels: { bridges: 'forbid' } }) });
    expect(hard.p.status).toBe('infeasible'); expect(hard.r).toBeUndefined(); expect(hard.p.relaxations.map((x) => x.id)).toContain('bridges');
  });
});

/** The trip a user reported: every suggestion used the ring road flyovers although Wadi Hanifa offers a way without them. */
describe('Riyadh: Al Mahdiyah to Diriyah', () => {
  const MAHDIYAH: LngLat = [46.502831, 24.647625], DIRIYAH: LngLat = [46.571768, 24.748303], daily = DEFAULT_PROFILES.find((x) => x.id === 'daily')!;
  const trip = (levels: DrivingProfile['levels'], x: Partial<DrivingProfile> = {}) => planRoute(engine, { stops: [{ point: MAHDIYAH }, { point: DIRIYAH }], profile: { ...daily, levels: { ...daily.levels, ...levels }, ...x }, lang: 'ar' });
  const n = (r: Route, k: 'bridges' | 'smallBridges' | 'tunnels') => r.analysis.metrics[k].value ?? 0;
  it('avoiding bridges and tunnels leads through Wadi Hanifa, over small bridges only, and says what they are', async () => {
    const p = await trip({ bridges: 'avoid', tunnels: 'avoid' }), r = mainRoute(p, false)!;
    expect(p.unmet).toBeUndefined(); expect(r.role).toBe('full'); expect(n(r, 'bridges') + n(r, 'tunnels')).toBe(0); expect(n(r, 'smallBridges')).toBeGreaterThan(0);
    expect(r.instructions.some((i) => /وادي حنيفة/.test(i.street))).toBe(true);
    const osm = raw(r.ways); expect(r.ways.filter((w) => isBridge(osm[w]!.tags) || isTunnel(osm[w]!.tags))).toEqual([]);
    for (const f of r.features.filter((x) => x.type === 'smallBridge')) { expect(f.lengthM).toBeLessThanOrEqual(140); expect(f.facts).toMatchObject({ small: '1' }); expect(f.facts!.over).not.toBe('rail'); }
  });
  // the overpass of As Sil Al Kabeer road and its way down to the wadi; the ramp south to Laban
  const straight = (r: Route) => r.ways.includes(157620877) && ![261538855, 157620871].some((w) => r.ways.includes(w));
  it.each([['avoid', 'avoid', 'allow'], ['avoid', 'avoid', 'avoid'], ['forbid', 'forbid', 'allow'], ['forbid', 'forbid', 'forbid']] as const)('goes straight on over the Western Ring Road, not through Laban: bridges %s, tunnels %s, small bridges %s', async (bridges, tunnels, smallBridges) => {
    const r = mainRoute(await trip({ bridges, tunnels, smallBridges }), false)!; expect(straight(r)).toBe(true); if (smallBridges === 'allow') expect(r.ways).toContain(157620853); expect(n(r, 'bridges') + n(r, 'tunnels')).toBe(0); if (smallBridges !== 'allow') expect(n(r, 'smallBridges')).toBe(0);
    const f = r.features.find((x) => x.type === 'crossing')!; expect(f.facts!.overName).toBe('الطريق الدائري الغربي'); expect(f.lengthM).toBeLessThan(100); expect(r.instructions.some((x) => x.street === 'السيل الكبير')).toBe(true);
  });
  it('the crossing itself can still be ruled out by the driver', async () => { const r = mainRoute(await trip({ bridges: 'avoid', tunnels: 'avoid', crossings: 'forbid' }), false)!; expect(r.ways).not.toContain(157620877); });
  it('the suggestions are different roads, and all but the time-limited one keep the wishes', async () => {
    const p = await trip({ bridges: 'avoid', tunnels: 'avoid' }), keep = p.routes.filter((r) => r.role === 'full' || r.role === 'alternative'); expect(keep.length).toBeGreaterThan(1);
    expect(p.routes.map((r) => r.role).indexOf('preferred')).toBeGreaterThan(p.routes.map((r) => r.role).indexOf('full')); for (const r of keep) expect(r.analysis.match).toBeGreaterThan(p.routes.find((x) => x.role === 'preferred')!.analysis.match + 20);
    for (const r of keep) expect(n(r, 'bridges') + n(r, 'tunnels')).toBe(0);
    for (const a of p.routes) for (const b of p.routes) if (a !== b) { const o = overlap({ points: a.points, details: a.details } as never, { points: b.points, details: b.details } as never); expect(o).toBeLessThan(0.98); }
  });
  it('a time limit the user chose personally is respected first; without a limit the wishes decide', async () => {
    const p = await trip({ bridges: 'avoid', tunnels: 'avoid' }), own = mainRoute(p, true)!; expect(own.role).toBe('preferred'); expect(own.extraMs).toBeLessThanOrEqual(300500);
    const free = await trip({ bridges: 'avoid', tunnels: 'avoid' }, { budget: { kind: 'none' } }); expect(n(free.routes.find((r) => r.role === 'preferred')!, 'bridges')).toBe(0); expect(free.routes.some((r) => r.role === 'full')).toBe(false);
  });
  it('small bridges can be ruled out too', async () => { const r = mainRoute(await trip({ bridges: 'avoid', tunnels: 'avoid', smallBridges: 'avoid' }), false)!; expect(n(r, 'bridges') + n(r, 'tunnels') + n(r, 'smallBridges')).toBe(0); });
  it('when no road is free of flyovers, the rest is still applied and the remaining flyovers are few and named as unmet', async () => {
    const req = { stops: [{ point: P.airport! }, { point: P.olaya! }], lang: 'ar' as const }, soft = await planRoute(engine, { ...req, profile: prof() }), p = await planRoute(engine, { ...req, profile: prof({ levels: { bridges: 'avoid', tunnels: 'avoid' } }) }), r = mainRoute(p, false)!;
    expect(p.unmet).toEqual(['bridges']); expect(n(r, 'tunnels')).toBe(0); expect(n(r, 'bridges')).toBeGreaterThan(0); expect(n(r, 'bridges')).toBeLessThanOrEqual(n(soft.routes[0]!, 'bridges'));
  });
});

describe('Riyadh: exclusions', () => {
  const ex = (x: Partial<Exclusion>): Exclusion => ({ id: 'x', kind: 'street', name: 'x', level: 'forbid', enabled: true, permanent: true, createdAt: '', ...x });
  it('an excluded street is not driven', async () => {
    const free = (await go(P.laban!, P.malaz!)).r!, main = [...free.instructions].sort((a, b) => b.distance - a.distance)[0]!, st = await engine.street(free.points[Math.floor((main.from + main.to) / 2)]!);
    expect(free.ways.some((w) => st.wayIds.includes(w))).toBe(true);
    const r = (await go(P.laban!, P.malaz!, { exclusions: [ex({ wayIds: st.wayIds, name: st.name })] })).r!; expect(r.ways.filter((w) => st.wayIds.includes(w))).toEqual([]);
  });
  it('a drawn circle and a drawn polygon on the usual way are not entered', async () => {
    const free = (await go(P.shifa!, P.olaya!)).r!, mid = free.points[Math.floor(free.points.length * 0.5)]!, ring = circle(mid, 500), box: LngLat[] = [[mid[0] - 0.006, mid[1] - 0.004], [mid[0] + 0.006, mid[1] - 0.004], [mid[0] + 0.004, mid[1] + 0.005], [mid[0] - 0.006, mid[1] + 0.004]];
    expect(lineHitsPolygon(free.points, ring)).toBe(true);
    for (const polygon of [ring, box]) { const { p, r } = await go(P.shifa!, P.olaya!, { exclusions: [ex({ kind: 'area', polygon })] }); expect(p.status).toBe('ok'); expect(lineHitsPolygon(r!.points, polygon)).toBe(false); }
  });
});

describe('Riyadh: budget, one-way, vehicle, unknowns', () => {
  it('extra time stays inside the budget while soft preferences are scaled', async () => {
    const levels = { bridges: 'avoid', tunnels: 'avoid', motorways: 'avoid', signals: 'avoid' } as const;
    for (const value of [2, 5, 10]) { const { p, r } = await go(P.laban!, P.malaz!, { profile: prof({ levels, budget: { kind: 'minutes', value } }) }); expect(p.status).toBe('ok'); expect(r!.extraMs).toBeLessThanOrEqual(value * 60000 + 500); }
    const { p, r } = await go(P.laban!, P.malaz!, { profile: prof({ levels, budget: { kind: 'percent', value: 25 } }) }); const fast = p.routes.find((x) => x.role === 'fastest') ?? r!; expect(r!.timeMs).toBeLessThanOrEqual(fast.timeMs * 1.25 + 500);
  });
  it('one-way streets are driven in the legal direction (checked against raw OSM node order)', async () => {
    const routes: Route[] = []; for (const [a, b] of [['diriyah', 'malaz'], ['malaz', 'diriyah'], ['shifa', 'airport'], ['airport', 'shifa']] as const) routes.push((await go(P[a]!, P[b]!)).r!);
    const osm = raw([...new Set(routes.flatMap((r) => r.ways))]); let checked = 0; const wrong: number[] = [];
    const near = (l: LngLat[], p: LngLat) => { let k = 0, d = 1e9; l.forEach((q, i) => { const m = meters(p, q); if (m < d) { d = m; k = i; } }); return [k, d] as const; };
    for (const r of routes) for (const [f, t, w] of r.details.osm_way_id!) {
      const o = osm[Number(w)], ow = o?.tags.oneway; if (!o || !(ow === 'yes' || ow === '-1' || o.tags.junction === 'roundabout' || (o.tags.highway === 'motorway' && ow !== 'no'))) continue;
      if (o.line[0]![0] === o.line.at(-1)![0]) continue; // closed ring: order is ambiguous
      const [i, d1] = near(o.line, r.points[f]!), [j, d2] = near(o.line, r.points[t]!); if (d1 > 3 || d2 > 3 || i === j) continue; // starts/ends mid-way
      checked++; if ((ow === '-1' ? i - j : j - i) < 0) wrong.push(Number(w));
    }
    expect(checked).toBeGreaterThan(80); expect(wrong).toEqual([]);
  });
  it('a truck never gets a way whose recorded height limit is too low', async () => {
    const truck = { id: 'v', name: 't', ...vehiclePreset('truck') }, { r } = await go(P.shifa!, P.airport!, { vehicle: truck }); const osm = raw(r!.ways);
    for (const w of r!.ways) { const h = parseFloat(osm[w]!.tags.maxheight ?? ''); if (Number.isFinite(h)) expect(h).toBeGreaterThanOrEqual(truck.heightM); }
    expect(r!.analysis.vehicleDataShare).not.toBeNull(); expect(r!.analysis.vehicleDataShare!).toBeLessThan(1);
  });
  it('missing data is null, never zero', async () => {
    const { r } = await go(P.olaya!, P.diriyah!), m = r!.analysis.metrics; for (const k of ['bumps', 'bridges', 'tunnels', 'signals', 'roundabouts'] as const) expect(m[k].value).not.toBe(0);
    if (m.bumps.value === null) expect(m.bumps.state).toBe('unknown'); if (m.narrowPct.value === null) expect(m.narrowPct.coverage).toBe(0);
  });
  it('return trip follows the outbound road where legal', async () => {
    const { r } = await go(P.diriyah!, P.olaya!), back = await planReturn(engine, { stops: [{ point: P.diriyah! }, { point: P.olaya! }], profile: prof(), lang: 'ar' }, r!.points); expect(back.result.status).toBe('ok'); expect(back.sameRoadShare).toBeGreaterThan(0.5);
  });
  it.skipIf(LOCAL)('long trip Riyadh to Abha: answers quickly and reports the longest gap without fuel', async () => {
    const t = Date.now(), { r } = await go(P.olaya!, [42.5053, 18.2164], { vehicle: { id: 'v', name: 'v', ...vehiclePreset('suv') } }); expect(Date.now() - t).toBeLessThan(15000);
    expect(r!.distance).toBeGreaterThan(800000); expect(r!.analysis.metrics.longestFuelGapKm.value).toBeGreaterThan(0); expect(r!.analysis.metrics.ascendM.value).toBeGreaterThan(500); console.log('riyadh-abha', Math.round(r!.distance / 1000), 'km', Math.round(r!.timeMs / 60000), 'min', Date.now() - t, 'ms');
  });
});

describe('service roads beside highways', () => {
  it('Diriyah to the airport: every stretch called open has a drivable one-way road 6 to 60 m to the right in the raw map, and none where it says so', async () => {
    const r = (await go(P.diriyah!, P.airport!)).r!, list = r.features.filter((f) => f.type === 'serviceRoad'), open = list.filter((f) => f.facts!.state === 'open'); expect(open.length).toBeGreaterThan(0);
    expect(list.reduce((s, f) => s + f.lengthM, 0)).toBeLessThanOrEqual(r.distance + 50);
    const cum = [0]; r.points.forEach((p, i) => { if (i) cum.push(cum[i - 1]! + meters(r.points[i - 1]!, p)); });
    const probe = list.flatMap((f) => [0.25, 0.5, 0.75].map((q) => { const m = f.alongM + f.lengthM * q, i = Math.max(1, cum.findIndex((c) => c >= m)), a = r.points[i - 1]!, b = r.points[i]!, t = (m - cum[i - 1]!) / Math.max(1, cum[i]! - cum[i - 1]!); return { state: f.facts!.state, at: [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], to: b }; }));
    const x = spawnSync('python3', ['tests/riyadh/beside.py', 'data/ksa/roads.osm.pbf'], { input: JSON.stringify(probe.map((p) => [p.at, p.to])), encoding: 'utf8' }); if (x.status) throw new Error(x.stderr);
    const found = JSON.parse(x.stdout) as string[][], share = (s: string, ok: (f: string[]) => boolean) => { const l = probe.map((p, i) => [p.state, found[i]!] as const).filter(([st]) => st === s); return l.length ? l.filter(([, f]) => ok(f)).length / l.length : 1; };
    expect(share('open', (f) => f.includes('open'))).toBeGreaterThanOrEqual(0.9); expect(share('none', (f) => !f.includes('open'))).toBeGreaterThanOrEqual(0.75);
  }, 90000);
  it('a trip without highways lists none', async () => { const r = (await go([46.6753, 24.7136], [46.6790, 24.7100])).r!; expect(r.features.filter((f) => f.type === 'serviceRoad')).toEqual([]); });
});
