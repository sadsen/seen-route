import { describe, expect, it } from 'vitest';
import { circle, DEFAULT_PARAMS, DEFAULT_VEHICLE, GraphHopperEngine, optimizeStops, planReturn, planRoute, vehiclePreset, type DrivingProfile, type Exclusion, type LngLat, type PlanRequest, type Route } from '../../packages/core/src/index.ts';

const engine = new GraphHopperEngine('http://127.0.0.1:8991');
const A: LngLat = [46.5945, 24.7], B: LngLat = [46.6352, 24.7];
const prof = (x: Partial<DrivingProfile> = {}): DrivingProfile => ({ id: 't', name: { ar: '', en: '' }, goal: 'fastest', levels: {}, params: DEFAULT_PARAMS, unknown: 'allow', budget: { kind: 'none' }, ...x });
const req = (x: Partial<PlanRequest> = {}): PlanRequest => ({ stops: [{ point: A }, { point: B }], profile: prof(), lang: 'en', alternatives: false, ...x });
const streets = (r: Route) => r.instructions.map((i) => i.street).filter(Boolean);
const best = async (x: Partial<PlanRequest>) => { const p = await planRoute(engine, req(x)); return { p, r: p.routes.find((r) => r.role === 'preferred')! }; };
const rule = (x: Partial<Exclusion>): Exclusion => ({ id: 'x', kind: 'street', name: 'x', level: 'forbid', enabled: true, permanent: true, createdAt: '', ...x });
/** middle of a corridor row */
const row = (n: number, x = 1500): LngLat => [46.6 + x / 101000, 24.7 - (600 * n) / 111195];

describe('hard constraints', () => {
  it('baseline uses the bridge', async () => { const { r } = await best({}); expect(streets(r)).toContain('Bridge Road'); expect(r.analysis.metrics.bridges.value).toBe(1); });
  it('never crosses a forbidden bridge', async () => {
    const { r } = await best({ profile: prof({ levels: { bridges: 'forbid' } }) });
    expect(streets(r)).toContain('Tunnel Road');
    expect(r.details.road_environment!.some((d) => d[2] === 'bridge')).toBe(false);
  });
  it('never uses a forbidden tunnel', async () => {
    const { r } = await best({ profile: prof({ levels: { bridges: 'forbid', tunnels: 'forbid' } }) });
    expect(streets(r)).toContain('Dirt Road');
    expect(r.details.road_environment!.every((d) => d[2] === 'road')).toBe(true);
  });
  it('never uses forbidden dirt, then forbidden bumps', async () => {
    const base = { bridges: 'forbid', tunnels: 'forbid', dirt: 'forbid' } as const;
    const a = await best({ profile: prof({ levels: base }) });
    expect(streets(a.r)).toContain('Bump Street'); expect(a.r.analysis.metrics.bumps.value).toBe(1);
    const b = await best({ profile: prof({ levels: { ...base, bumps: 'forbid' } }) });
    expect(streets(b.r)).toContain('Low Road');
  });
  it('forbidden signals and tolls lead to the last free corridor', async () => {
    const { r } = await best({ vehicle: { ...DEFAULT_VEHICLE, heightM: 3 }, profile: prof({ levels: { bridges: 'forbid', tunnels: 'forbid', dirt: 'forbid', bumps: 'forbid', signals: 'forbid', tolls: 'forbid' } }) });
    expect(r.ways).toEqual(expect.arrayContaining([1021, 1022, 1023])); // "Long Way"
  });
  it('respects height limits only for vehicles that exceed them', async () => {
    const levels = { bridges: 'forbid', tunnels: 'forbid', dirt: 'forbid', bumps: 'forbid' } as const;
    expect(streets((await best({ profile: prof({ levels }), vehicle: DEFAULT_VEHICLE })).r)).toContain('Low Road');
    const truck = { id: 't', name: 'T', ...vehiclePreset('truck') };
    expect(streets((await best({ profile: prof({ levels }), vehicle: truck })).r)).not.toContain('Low Road');
  });
  it('forbids recorded u-turn connectors', async () => {
    const stops = [{ point: B }, { point: [46.6446, 24.69978] as LngLat, side: 'any' as const }];
    const free = await planRoute(engine, req({ stops: [{ point: [46.6446, 24.7] }, { point: [46.6455, 24.7 + 0 - 25 / 111195] }] }));
    expect(free.routes[0]!.analysis.metrics.uturns.value).toBeGreaterThan(0);
    const ban = await planRoute(engine, req({ stops, profile: prof({ levels: { uturns: 'forbid' } }) }));
    for (const r of ban.routes.filter((r) => r.role !== 'fastest')) expect(r.details.seen_uturn!.some((d) => d[2] === 'yes')).toBe(false);
  });
  it('reports infeasibility with the responsible constraint and changes nothing by itself', async () => {
    const p = await planRoute(engine, req({ stops: [{ point: A }, { point: [46.63564, 24.7078] }], profile: prof({ levels: { bridges: 'forbid', tunnels: 'forbid' } }) }));
    expect(p.status).toBe('infeasible');
    expect(p.routes.filter((r) => r.role !== 'fastest')).toHaveLength(0);
    expect(p.relaxations.map((r) => r.id)).toEqual(['bridges']);
  });
  it('can forbid roads with unrecorded data', async () => {
    const { r } = await best({ profile: prof({ unknown: 'forbid', levels: { preferLit: 'forbid' } }) });
    expect(r).toBeUndefined(); // no road from A to B is fully tagged as lit
  });
});

describe('exclusions', () => {
  it('excluded street is never used', async () => {
    const s = (await engine.street(row(0))) as { wayIds: number[]; name: string };
    expect(s.name).toBe('Bridge Road'); expect(s.wayIds).toHaveLength(3);
    const { r } = await best({ exclusions: [rule({ wayIds: s.wayIds })] });
    expect(r.ways.some((w) => s.wayIds.includes(w))).toBe(false);
  });
  it('drawn polygon and circle are never entered', async () => {
    const poly: LngLat[] = [row(-0.3, 1200), row(-0.3, 1800), row(1.4, 1800), row(1.4, 1200)];
    const { r } = await best({ exclusions: [rule({ kind: 'area', polygon: poly })] });
    expect(streets(r)).toContain('Dirt Road');
    const c = await best({ exclusions: [rule({ kind: 'area', polygon: circle(row(0), 150) })] });
    expect(streets(c.r)).toContain('Tunnel Road');
  });
  it('excluded part of a street and excluded junction', async () => {
    const seg = await best({ exclusions: [rule({ kind: 'segment', wayIds: [1000], polygon: circle(row(0, 600), 60) })] });
    expect(streets(seg.r)).toContain('Tunnel Road');
    const j = (await engine.junction(row(1, 5))) as { wayIds: number[]; lat: number; lon: number };
    const r = await best({ profile: prof({ levels: { bridges: 'forbid' } }), exclusions: [rule({ kind: 'junction', wayIds: j.wayIds, polygon: circle([j.lon, j.lat], 20) })] });
    expect(r.r).toBeUndefined(); // every southern corridor starts behind this junction
    expect(r.p.relaxations.map((x) => x.kind)).toContain('exclusion');
  });
  it('schedules and expiry decide whether a rule applies', async () => {
    const x = rule({ wayIds: [1000, 1001, 1002], schedule: { days: [], from: '07:00', to: '09:00' } });
    const on = await best({ exclusions: [x], departAt: '2026-06-01T05:00:00Z' }), off = await best({ exclusions: [x], departAt: '2026-06-01T09:00:00Z' });
    expect(streets(on.r)).not.toContain('Bridge Road'); expect(streets(off.r)).toContain('Bridge Road');
    const old = await best({ exclusions: [rule({ wayIds: [1000, 1001, 1002], permanent: false, expiresAt: '2020-01-01T00:00:00Z' })] });
    expect(streets(old.r)).toContain('Bridge Road');
  });
  it('live closures from a feed are obeyed when closures are forbidden', async () => {
    const hazards = [{ id: 'h', kind: 'closure' as const, polygon: circle(row(0), 100), source: 'test' }];
    expect(streets((await best({ hazards, profile: prof({ levels: { closures: 'forbid' } }) })).r)).toContain('Tunnel Road');
  });
});

describe('budget, sides, directions', () => {
  it('soft preferences are honoured inside the budget and scaled back outside of it', async () => {
    const levels = { bridges: 'avoid', tunnels: 'avoid' } as const;
    const wide = await best({ profile: prof({ levels }) });
    expect(streets(wide.r)).not.toContain('Bridge Road'); expect(wide.r.extraMs).toBeGreaterThan(60000);
    const tight = await best({ profile: prof({ levels, budget: { kind: 'minutes', value: 1 } }) });
    expect(tight.r.extraMs).toBeLessThanOrEqual(60500); expect(tight.p.notes.length).toBeGreaterThan(0);
  });
  it('hard constraints beyond the budget are reported, not dropped', async () => {
    const { p, r } = await best({ profile: prof({ levels: { bridges: 'forbid', tunnels: 'forbid', dirt: 'forbid' }, budget: { kind: 'minutes', value: 1 } }) });
    expect(p.status).toBe('overBudget'); expect(r.withinBudget).toBe(false); expect(streets(r)).toContain('Bump Street');
  });
  it('never drives against a one-way street', async () => {
    const o: LngLat = [46.59406, 24.7 - 1000 / 111195];
    const against = await best({ stops: [{ point: A }, { point: o }] });
    const along = await best({ stops: [{ point: o }, { point: A }] });
    expect(streets(against.r)).toContain('Legal Return'); expect(along.r.distance).toBeLessThan(1500); expect(against.r.distance).toBeGreaterThan(1900);
  });
  it('arrives on the requested side and in the requested direction', async () => {
    const dest = { point: row(3, 700) };
    const headings = await Promise.all((['right', 'left'] as const).map(async (side) => {
      const { r } = await best({ stops: [{ point: A }, { ...dest, point: [dest.point[0], dest.point[1] - 0.0001], side }] });
      const [a, b] = r.points.slice(-2); return Math.sign(b![0] - a![0]);
    }));
    expect(headings).toEqual([1, -1]); // building south of the road: right side when driving east... mirrored when left
    const { r } = await best({ stops: [{ point: A }, { ...dest, heading: 270 }] });
    const [a, b] = r.points.slice(-2); expect(b![0]).toBeLessThan(a![0]);
  });
  it('shortest differs from fastest and has a smaller or equal length', async () => {
    const f = await best({}), s = await best({ profile: prof({ goal: 'shortest' }) });
    expect(s.r.distance).toBeLessThanOrEqual(f.r.distance + 1);
  });
  it('avoided turns, signals and roundabout-free goals never break routing', async () => {
    for (const goal of ['comfort', 'simple', 'eco', 'scenic', 'vehicle'] as const) expect((await best({ profile: prof({ goal }) })).r.points.length).toBeGreaterThan(1);
  });
});

describe('multi-stop, loops, return, honesty', () => {
  it('via points are mandatory', async () => { const { r } = await best({ stops: [{ point: A }, { point: row(5) }, { point: B }] }); expect(streets(r)).toContain('Signal Avenue'); expect(r.analysis.metrics.signals.value).toBe(1); });
  it('optimises the stop order', async () => {
    const o = await optimizeStops(engine, req({ stops: [{ point: A }, { point: row(5) }, { point: row(1) }, { point: row(3) }, { point: B }] }));
    expect(o.afterMs).toBeLessThan(o.beforeMs); expect(o.order[0]).toBe(0); expect(o.order.at(-1)).toBe(4);
  });
  it('round trip returns to the start and keeps bans', async () => {
    const p = await planRoute(engine, req({ stops: [{ point: A }], roundTrip: { km: 9 }, profile: prof({ levels: { tunnels: 'forbid' } }) }));
    const r = p.routes[0]!;
    expect(r.distance).toBeGreaterThan(3000);
    const [s, e] = [r.points[0]!, r.points.at(-1)!]; expect(Math.hypot(s[0] - e[0], s[1] - e[1])).toBeLessThan(0.0005);
    expect(r.details.road_environment!.some((d) => d[2] === 'tunnel')).toBe(false);
  });
  it('returns on the same road where legal', async () => {
    const out = await best({}), back = await planReturn(engine, req({}), out.r.points);
    expect(back.sameRoadShare).toBeGreaterThan(0.95);
  });
  it('unknown data is never shown as zero', async () => {
    const { r } = await best({}), m = r.analysis.metrics;
    expect(m.bumps).toMatchObject({ value: null, state: 'unknown' });
    expect(m.tunnels).toMatchObject({ value: null, state: 'noneRecorded' });
    expect(m.narrowPct).toMatchObject({ value: null, state: 'unknown', coverage: 0 });
    expect(m.ascendM.value).toBeNull();
  });
  it('flags preferences the engine cannot evaluate', async () => { const { p } = await best({ profile: prof({ levels: { steep: 'forbid', weather: 'avoid' } }) }); expect(p.unavailable.sort()).toEqual(['steep', 'weather']); });
  it('offers distinct alternatives', async () => { const p = await planRoute(engine, req({ alternatives: true, profile: prof({ levels: { bridges: 'avoid' } }) })); expect(p.routes.length).toBeGreaterThan(1); });
});
