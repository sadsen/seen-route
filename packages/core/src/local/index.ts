import { GraphHopperEngine } from '../graphhopper.ts';
import { meters } from '../geo.ts';
import type { LngLat } from '../types.ts';
import { LocalError, LocalRouter, type LocalRequest } from './engine.ts';
import { LocalGraph } from './graph.ts';
import { LocalPlaces } from './places.ts';

/** On-device routing for one region. It answers the same requests as the server engine, so planning, bans, checks and analysis run unchanged on top of it. */
export function localEngine(roads: ArrayBuffer, places: string, nodes: string): GraphHopperEngine {
  const g = new LocalGraph(roads), router = new LocalRouter(g), index = new LocalPlaces(places, nodes);
  const attributes = Object.fromEntries([...g.attributes, 'osm_way_id', 'average_slope', 'max_slope', 'curvature', 'orientation'].map((k) => [k, []]));
  const pairs = (e: number) => { const s = g.shape(e), l: LngLat[] = []; for (let i = 0; i < s.length; i += 3) l.push([s[i]!, s[i + 1]!]); return l; };
  const closest = (q: URLSearchParams) => { const p: LngLat = [Number(q.get('lon')), Number(q.get('lat'))], s = g.nearest(p, () => true); if (!s) throw new LocalError('PointNotFoundException', 'no road near this point'); return { p, s }; };
  const nameOf = (e: number) => g.names[g.name[e]!]!, refOf = (e: number) => g.names[g.ref[e]!]!;
  const street = (q: URLSearchParams) => {
    const { s } = closest(q), e0 = s.edge, name = nameOf(e0), ref = refOf(e0), ways = new Set([g.ways[e0]!]), lines = [pairs(e0)], edges = new Set([e0]), queue: [number, number][] = [[g.tail(e0 * 2), 0], [g.head(e0 * 2), 0]], seen = new Set(queue.map((x) => x[0]));
    if (name || ref) for (let k = 0; k < queue.length && edges.size < 4000; k++) { const [n, gap] = queue[k]!; for (let i = g.outAt[n]!; i < g.outAt[n + 1]!; i++) { const a = g.out[i]!, e = a >> 1, same = name ? nameOf(e) === name : refOf(e) === ref, next = same ? 0 : gap + 1; if (next > 2 || edges.has(e)) continue; if (same) { edges.add(e); ways.add(g.ways[e]!); lines.push(pairs(e)); } const h = g.head(a); if (!seen.has(h)) { seen.add(h); queue.push([h, next]); } } }
    const c = g.combos[Math.max(g.fwd[e0]!, g.rev[e0]!)]!;
    return { name, ref, wayId: g.ways[e0], wayIds: [...ways], distanceM: Math.round(s.distance), snapped: s.point, segment: pairs(e0), lines, properties: Object.fromEntries(g.attributes.map((k, i) => [k, c[i] === null ? 'Infinity' : String(c[i]).toLowerCase()])) };
  };
  const junction = (q: URLSearchParams) => {
    const { p, s } = closest(q), queue = [g.tail(s.edge * 2), g.head(s.edge * 2)], seen = new Set(queue); let best = -1, bd = Infinity;
    for (let k = 0; k < queue.length && seen.size < 300; k++) { const n = queue[k]!; if (g.outAt[n + 1]! - g.outAt[n]! >= 3 && meters(p, g.at(n)) < bd) { bd = meters(p, g.at(n)); best = n; } for (let i = g.outAt[n]!; i < g.outAt[n + 1]!; i++) { const h = g.head(g.out[i]!); if (!seen.has(h)) { seen.add(h); queue.push(h); } } }
    if (best < 0) throw new LocalError('PointNotFoundException', 'no junction near this point');
    const es = Array.from(g.out.subarray(g.outAt[best]!, g.outAt[best + 1]!), (a) => a >> 1), at = g.at(best);
    return { lat: at[1], lon: at[0], wayIds: [...new Set(es.map((e) => g.ways[e]!))], names: [...new Set(es.map(nameOf).filter(Boolean))], distanceM: Math.round(bd) };
  };
  const answer = (url: URL, body: never): unknown => {
    const q = url.searchParams, at: LngLat = [Number(q.get('lon')), Number(q.get('lat'))];
    switch (url.pathname) {
      case '/info': return { encoded_values: attributes };
      case '/route': return { paths: router.route(body as LocalRequest) };
      case '/seen/meta': return { engine: 'SEEN on-device', dataset: 'OpenStreetMap', dataDate: g.dataDate, importDate: g.dataDate, bbox: g.bbox, elevation: true, places: index.rows.length, roadNodes: index.nodeCount };
      case '/seen/search': return index.search(q.get('q') ?? '', q.get('lat') ? at : null, Number(q.get('limit') ?? 12));
      case '/seen/places': return index.near((q.get('kinds') ?? '').split(','), at, Number(q.get('radius') ?? 1000));
      case '/seen/corridor': { const b = body as { points: LngLat[]; kinds: string[]; radius: number }; return index.corridor(b.points, b.kinds, b.radius); }
      case '/seen/annotate': { const b = body as { points: LngLat[]; ways: [number, number, unknown][] }; return index.annotate(b.points, b.ways); }
      case '/seen/street': return street(q); case '/seen/junction': return junction(q);
      default: throw new LocalError('NotFound', url.pathname);
    }
  };
  return new GraphHopperEngine('http://local', async (u, init) => {
    try { return Response.json(answer(new URL(u), (init?.body ? JSON.parse(String(init.body)) : undefined) as never)); }
    catch (e) { if (!(e instanceof LocalError)) throw e; return Response.json({ message: e.message, hints: [{ details: e.detail, point_index: e.index }] }, { status: 400 }); }
  });
}
export { LocalGraph, LocalRouter };
