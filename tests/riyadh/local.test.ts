/** The on-device engine must return the server engine's answer: same roads, same rules, same time and distance. Needs data/local (npm run data:trial) and :8989. */
import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { GraphHopperEngine, type CustomModel, type LngLat } from '../../packages/core/src/index.ts';
import { localEngine, LocalGraph, LocalRouter } from '../../packages/core/src/local/index.ts';

const have = existsSync('data/local/roads.bin'), U = process.env.SEEN_KSA_ENGINE ?? 'http://127.0.0.1:8989';
describe.skipIf(!have)('on-device engine equals the server engine', () => {
  const file = (n: string) => readFileSync(`data/local/${n}`), bin = () => { const b = file('roads.bin'); return b.buffer.slice(b.byteOffset, b.byteOffset + b.length) as ArrayBuffer; };
  const r = have ? new LocalRouter(new LocalGraph(bin())) : null!;
  let seed = 7; const rnd = () => (seed = (seed * 48271) % 2147483647) / 2147483647, pt = (): LngLat => [46.55 + rnd() * 0.3, 24.58 + rnd() * 0.32];
  const cases: [string, Partial<CustomModel>, object][] = [
    ['no preferences', {}, {}], ['truck', {}, { profile: 'truck' }], ['no bridges', { priority: [{ if: 'road_environment == BRIDGE', multiply_by: '0' }] }, {}],
    ['no tunnels, fewer turns', { priority: [{ if: 'road_environment == TUNNEL', multiply_by: '0' }], turn_penalty: [{ if: '(change_angle < -40 || change_angle > 40)', add: '40' }] }, {}],
    ['cost of entering a bridge', { turn_penalty: [{ if: 'road_environment == BRIDGE && prev_road_environment != BRIDGE', add: '240' }] }, {}],
    ['no u-turns', { priority: [{ if: 'seen_uturn == YES', multiply_by: '0' }] }, { u_turn_costs: -1 }], ['shortest', { distance_influence: 2000 }, {}],
    ['excluded area', { priority: [{ if: 'in_x', multiply_by: '0' }], areas: { type: 'FeatureCollection', features: [{ type: 'Feature', id: 'x', properties: {}, geometry: { type: 'Polygon', coordinates: [[[46.68, 24.70], [46.72, 24.70], [46.72, 24.74], [46.68, 24.74], [46.68, 24.70]]] } }] } as never }, {}],
    ['three stops', {}, { stops: 3 }], ['arrive on the right side', {}, { curbsides: ['any', 'right'] }],
  ];
  for (const [name, model, extra] of cases) it(name, async () => {
    let routes = 0; const off: string[] = [];
    for (let i = 0; i < 25; i++) {
      const { stops = 2, ...x } = extra as { stops?: number }, body = { profile: 'car', points: Array.from({ length: stops }, pt), custom_model: { priority: [], speed: [], ...model }, details: ['osm_way_id'], instructions: false, points_encoded: false, elevation: true, ...((x as { curbsides?: string[] }).curbsides ? { force_curbside: false } : {}), ...x };
      const s = (await (await fetch(`${U}/route`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })).json()) as { paths?: { time: number; distance: number }[]; message?: string };
      let l: { time: number; distance: number } | null = null; try { l = r.route(body as never)[0]!; } catch { /* no route: the server must agree */ }
      if (!s.paths || !l) { if (!!s.paths !== !!l) off.push(`${i}: server ${s.message ?? 'route'} / device ${l ? 'route' : 'none'} ${JSON.stringify(body.points)}`); continue; }
      routes++; const a = s.paths[0]!; if (Math.abs(a.time - l.time) > a.time * 0.002 || Math.abs(a.distance - l.distance) > 15) off.push(`${i}: ${a.time}/${l.time} ms ${a.distance}/${l.distance} m ${JSON.stringify(body.points)}`);
    }
    expect(routes).toBeGreaterThan(15); expect(off).toEqual([]);
  });
  it('gives the same turn instructions, continue notices aside', async () => {
    let n = 0, equal = 0;
    for (let i = 0; i < 25; i++) {
      const body = { profile: 'car', points: [pt(), pt()], custom_model: { priority: [], speed: [] }, details: [], instructions: true, points_encoded: false, elevation: true };
      const s = (await (await fetch(`${U}/route`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })).json()) as { paths: { instructions: { sign: number; exit_number?: number }[] }[] };
      const a = s.paths[0]!.instructions.filter((x) => x.sign).map((x) => `${x.sign}/${x.exit_number ?? ''}`), b = r.route(body as never)[0]!.instructions.filter((x) => x.sign).map((x) => `${x.sign}/${x.exit_number ?? ''}`);
      // longest common run of steps, so one extra step does not count every later one as wrong
      const t = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0)); a.forEach((x, k) => b.forEach((y, m) => { t[k + 1]![m + 1] = x === y ? t[k]![m]! + 1 : Math.max(t[k]![m + 1]!, t[k + 1]![m]!); }));
      n += Math.max(a.length, b.length); equal += t[a.length]![b.length]!;
    }
    console.log(`instructions: ${equal} of ${n} equal`); expect(equal / n).toBeGreaterThan(0.95);
  });
  it('finds the same places and roads', async () => {
    const d = localEngine(bin(), file('places.tsv').toString(), file('nodes.tsv').toString()), s = new GraphHopperEngine(U), near: LngLat = [46.6753, 24.7136];
    for (const q of ['المملكة', 'مطار الملك خالد', 'العليا مول', 'Diriyah', 'طريق الملك فهد']) { const [a, b] = await Promise.all([s.search(q, near, 'ar', 15), d.search(q, near, 'ar', 15)]); expect(b[0]?.name, q).toBe(a[0]?.name); }
    const [a, b] = await Promise.all([s.street(near), d.street(near)]) as { name: string; wayIds: number[] }[]; expect(b!.name).toBe(a!.name); expect(b!.wayIds.length).toBeGreaterThan(0);
    const [j, k] = await Promise.all([s.junction(near), d.junction(near)]) as { lat: number; lon: number }[]; expect(Math.abs(j!.lat - k!.lat) + Math.abs(j!.lon - k!.lon)).toBeLessThan(1e-4);
  });
});
