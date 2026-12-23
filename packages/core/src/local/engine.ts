import type { CustomModel } from '../compile.ts';
import { angleDiff, meters, offset } from '../geo.ts';
import type { Detail, LngLat } from '../types.ts';
import { INF, Model } from './model.ts';
import type { LocalGraph, Snap } from './graph.ts';

/** The server's own profile rules (engine/custom_models/seen_car.json and seen_truck.json). */
const CAR: Partial<CustomModel> = { distance_influence: 10, priority: [{ if: '!car_access', multiply_by: '0' }, { if: 'road_access == PRIVATE', multiply_by: '0.1' }, { else_if: 'road_access == DESTINATION || road_access == DELIVERY || road_access == CUSTOMERS', multiply_by: '0.3' }], speed: [{ if: 'true', limit_to: 'car_average_speed' }] };
const TRUCK: Partial<CustomModel> = { priority: [{ if: 'hgv == NO', multiply_by: '0' }, { if: 'hgv == DELIVERY || hgv == DESTINATION', multiply_by: '0.3' }], speed: [{ if: 'true', multiply_by: '0.9' }, { if: 'true', limit_to: '90' }] };

export interface LocalRequest {
  profile: string; points: LngLat[]; custom_model?: CustomModel; details?: string[]; instructions?: boolean; calc_points?: boolean; u_turn_costs?: number; curbsides?: string[]; headings?: (number | 'NaN')[]; snap_preventions?: string[];
  algorithm?: string; 'alternative_route.max_paths'?: number; 'round_trip.distance'?: number; 'round_trip.seed'?: number;
}
interface Piece { arc: number; from: number; to: number } // shares of the arc that are driven, in driving direction
interface Leg { pieces: Piece[]; weight: number; from: Snap; to: Snap }
export class LocalError extends Error { detail: string; index?: number; constructor(detail: string, m: string, index?: number) { super(m); this.detail = detail; this.index = index; } }

export class LocalRouter {
  private g: LocalGraph; private cost: Float64Array; private parent: Int32Array; private stamp: Int32Array; private done: Uint8Array; private round = 0; private top: number;
  constructor(g: LocalGraph) {
    this.g = g; const n = g.edges * 2; this.cost = new Float64Array(n); this.parent = new Int32Array(n); this.stamp = new Int32Array(n); this.done = new Uint8Array(n);
    const k = g.attributes.indexOf('car_average_speed'); this.top = Math.max(...g.combos.map((c) => c[k] as number));
  }

  route(q: LocalRequest) {
    const truck = q.profile === 'truck', m = new Model(this.g, [CAR, ...(truck ? [TRUCK] : []), ...(q.custom_model ? [q.custom_model] : [])], q.u_turn_costs === -1 ? INF : q.u_turn_costs ?? (truck ? 300 : 120));
    const b = this.g.bbox; q.points.forEach((p, i) => { if (p[0] < b[0] || p[0] > b[2] || p[1] < b[1] || p[1] > b[3]) throw new LocalError('PointOutOfBoundsException', `point ${i} is outside this region`, i); });
    const env = this.g.attributes.indexOf('road_environment'), avoid = (q.snap_preventions ?? ['tunnel', 'bridge', 'ferry']).map((x) => x.toUpperCase());
    const usable = (e: number) => { const c = this.g.combo(e * 2) >= 0 ? this.g.combo(e * 2) : this.g.combo(e * 2 + 1); return !avoid.includes(String(this.g.combos[c]![env])) && (m.weight(e * 2) < INF || m.weight(e * 2 + 1) < INF); };
    const snap = (p: LngLat, i: number) => { const s = this.g.nearest(p, usable); if (!s) throw new LocalError('PointNotFoundException', `Cannot find point ${i}`, i); return s; };
    const out = (legs: Leg[]) => this.path(legs, m, q);
    if (q.algorithm === 'round_trip') return [out(this.loop(q, m, snap(q.points[0]!, 0), snap))];
    const snaps = q.points.map(snap), legs: Leg[] = [];
    for (let i = 1; i < snaps.length; i++) legs.push(this.leg(m, snaps[i - 1]!, snaps[i]!, q, i));
    const paths = [out(legs)];
    if (q.algorithm === 'alternative_route' && snaps.length === 2) {
      const used = new Map<number, number>(), found = [legs[0]!], real = (l: Leg) => l.pieces.reduce((n, p) => n + m.weight(p.arc) * (p.to - p.from), 0), best = real(legs[0]!);
      for (let k = 0; k < 5 && found.length < (q['alternative_route.max_paths'] ?? 2); k++) {
        for (const p of (k ? this.last : legs[0]!)!.pieces) used.set(p.arc, (used.get(p.arc) ?? 1) * 1.35);
        const l = this.leg(m, snaps[0]!, snaps[1]!, q, 1, used); this.last = l;
        const len = (x: Leg) => x.pieces.reduce((n, p) => n + this.g.dist[p.arc >> 1]! * (p.to - p.from), 0), share = Math.max(...found.map((f) => { const s = new Set(f.pieces.map((p) => p.arc)); return l.pieces.reduce((n, p) => n + (s.has(p.arc) ? this.g.dist[p.arc >> 1]! * (p.to - p.from) : 0), 0) / Math.max(1, len(l)); }));
        if (real(l) <= best * 1.6 && share < 0.7 && !loops(l)) { found.push(l); paths.push(out([l])); }
      }
    }
    return paths;
  }
  private last?: Leg;

  private loop(q: LocalRequest, m: Model, start: Snap, snap: (p: LngLat, i: number) => Snap): Leg[] {
    let seed = (q['round_trip.seed'] ?? 1) * 2654435761 >>> 0; const rnd = () => (seed = (Math.imul(seed ^ (seed >>> 15), 2246822519) + 0x9e3779b9) >>> 0) / 2 ** 32; rnd(); rnd();
    const total = q['round_trip.distance'] ?? 10000, h = q.headings?.[0], first = typeof h === 'number' ? h : rnd() * 360, turn = rnd() < 0.5 ? 1 : -1, side = total / 1.35 / 3, b = this.g.bbox;
    const a = offset(start.point, first, side * (0.85 + rnd() * 0.3)), c = offset(a, first + turn * 120, side * (0.85 + rnd() * 0.3)), stops = [start];
    for (const p of [a, c]) if (p[0] > b[0] && p[0] < b[2] && p[1] > b[1] && p[1] < b[3]) stops.push(snap(p, 0));
    if (stops.length < 2) throw new LocalError('ConnectionNotFoundException', 'no loop inside this region');
    stops.push(start); const used = new Map<number, number>(), legs: Leg[] = [];
    for (let i = 1; i < stops.length; i++) { const l = this.leg(m, stops[i - 1]!, stops[i]!, { ...q, headings: undefined, curbsides: undefined }, i, used); legs.push(l); for (const p of l.pieces) { used.set(p.arc, 5); used.set(p.arc ^ 1, 5); } }
    return legs;
  }

  /** Edge-based A*: a label is "arrived at the end of this arc", so turn restrictions and turn costs are exact. */
  private leg(m: Model, s: Snap, t: Snap, q: LocalRequest, idx: number, penal?: Map<number, number>): Leg {
    const g = this.g, round = ++this.round, heap = new Heap(), w = (a: number) => m.weight(a) * (penal?.get(a) ?? 1), low = 3.6 / this.top + m.perMeter;
    const goalAt = t.point, h = (n: number) => meters(g.at(n), goalAt) * low * 0.999;
    const sideOk = (sn: Snap, dir: number, i: number) => { const c = q.curbsides?.[i]; if (!c || c === 'any' || sn.node >= 0) return true; const p = q.points[i]!, l = g.line(sn.edge * 2), a = l[sn.segment]!, b = l[sn.segment + 1]!, x = (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]); return Math.abs(x) < 1e-14 || ((x < 0) !== (dir === 1)) === (c === 'right'); };
    const headingCost = (arc: number, i: number) => { const x = q.headings?.[i]; if (typeof x !== 'number') return 0; const along = arc & 1 ? (g.bearingOut(arc)) : g.bearingOut(arc); return Math.abs(angleDiff(along, x)) > 100 ? 600 : 0; };
    let best = INF, bestFrom = -2, bestDir = 0; // -1 = straight from the start on the same edge
    const reach = (arc: number, c: number) => {
      if (t.node >= 0) { if (g.head(arc) === t.node && c + headingCost(arc, idx) < best) { best = c + headingCost(arc, idx); bestFrom = arc; bestDir = -1; } return; }
      for (const d of [0, 1]) { const a = t.edge * 2 + d; if (g.tail(a) !== g.head(arc) || !sideOk(t, d, idx)) continue; const x = c + m.turnCost(arc, a) + w(a) * (d ? 1 - t.share : t.share) + headingCost(a, idx); if (x < best) { best = x; bestFrom = arc; bestDir = d; } }
    };
    const relax = (arc: number, c: number, from: number) => { if (c === INF || (this.stamp[arc] === round && c >= this.cost[arc]!)) return; this.stamp[arc] = round; this.done[arc] = 0; this.cost[arc] = c; this.parent[arc] = from; heap.push(c + h(g.head(arc)), arc); };
    if (s.node >= 0 && s.node === t.node) return { pieces: [], weight: 0, from: s, to: t };
    if (s.node >= 0) { for (let i = g.outAt[s.node]!; i < g.outAt[s.node + 1]!; i++) { const a = g.out[i]!, c = headingCost(a, idx - 1); relax(a, w(a) + c, -1); if (t.node < 0 && a >> 1 === t.edge && sideOk(t, a & 1, idx)) { const x = w(a) * (a & 1 ? 1 - t.share : t.share) + c; if (x < best) { best = x; bestFrom = -1; bestDir = a & 1; } } } }
    else for (const d of [0, 1]) {
      const a = s.edge * 2 + d; if (!sideOk(s, d, idx - 1)) continue; const at = d ? 1 - s.share : s.share, c = headingCost(a, idx - 1); relax(a, w(a) * (1 - at) + c, -1);
      if (t.node < 0 && t.edge === s.edge && sideOk(t, d, idx)) { const to = d ? 1 - t.share : t.share; if (to >= at) { const x = w(a) * (to - at) + c; if (x < best) { best = x; bestFrom = -1; bestDir = d; } } }
    }
    for (let k; (k = heap.pop()) >= 0; ) {
      if (this.done[k]) continue; this.done[k] = 1; const c = this.cost[k]!; if (c + h(g.head(k)) >= best) break;
      reach(k, c); const n = g.head(k);
      for (let i = g.outAt[n]!; i < g.outAt[n + 1]!; i++) { const a = g.out[i]!, x = w(a); if (x === INF) continue; const y = m.turnCost(k, a); if (y !== INF) relax(a, c + y + x, k); }
    }
    if (best === INF) throw new LocalError('ConnectionNotFoundException', 'Connection between locations not found');
    const pieces: Piece[] = []; let a = bestFrom;
    const startAt = (arc: number) => (s.node >= 0 ? 0 : arc & 1 ? 1 - s.share : s.share);
    if (bestDir >= 0) { const arc = t.edge * 2 + bestDir; pieces.push({ arc, from: bestFrom === -1 ? startAt(arc) : 0, to: bestDir ? 1 - t.share : t.share }); }
    while (a >= 0) { const p = this.parent[a]!; pieces.push({ arc: a, from: p < 0 ? startAt(a) : 0, to: 1 }); a = p; }
    return { pieces: pieces.reverse(), weight: best, from: s, to: t };
  }

  private path(legs: Leg[], m: Model, q: LocalRequest) {
    const g = this.g, pts: [number, number, number][] = [], spans: { arc: number; from: number; to: number; m: number; ms: number; leg: number }[] = []; let distance = 0, time = 0;
    const put = (p: [number, number, number]) => { const l = pts[pts.length - 1]; if (!l || Math.abs(l[0] - p[0]) > 5e-7 || Math.abs(l[1] - p[1]) > 5e-7) pts.push(p); };
    legs.forEach((leg, li) => {
      put([leg.from.point[0], leg.from.point[1], leg.from.z]);
      for (const p of leg.pieces) {
        const line = g.line(p.arc), cum = [0], start = pts.length - 1; for (let i = 1; i < line.length; i++) cum.push(cum[i - 1]! + meters([line[i - 1]![0], line[i - 1]![1]], [line[i]![0], line[i]![1]]));
        const total = cum[cum.length - 1]! || 1; for (let i = 0; i < line.length; i++) if (cum[i]! / total > p.from + 1e-9 && cum[i]! / total < p.to - 1e-9) put(line[i]!);
        if (p.to >= 1) put(line[line.length - 1]!); else put([leg.to.point[0], leg.to.point[1], leg.to.z]);
        const len = (g.dist[p.arc >> 1]! / 1000) * (p.to - p.from), ms = Math.round((len / m.speedOf(p.arc)) * 3600); distance += len; time += ms;
        if (pts.length - 1 > start) spans.push({ arc: p.arc, from: start, to: pts.length - 1, m: len, ms, leg: li });
      }
    });
    const details: Record<string, Detail[]> = {};
    for (const k of q.details ?? []) {
      const i = g.attributes.indexOf(k), l: Detail[] = [];
      for (const s of spans) {
        const e = s.arc >> 1, r = (s.arc & 1) * 2; let v: unknown = k === 'osm_way_id' ? g.ways[e]! : k === 'average_slope' ? g.slope[e * 4 + r]! : k === 'max_slope' ? g.slope[e * 4 + r + 1]! : k === 'curvature' ? g.curve[e]! / 100 : k === 'average_speed' ? Math.round(m.speedOf(s.arc) * 10) / 10 : g.combos[g.combo(s.arc)]?.[i] ?? null;
        if (typeof v === 'string') v = v.toLowerCase();
        const last = l[l.length - 1]; if (last && last[2] === v) last[1] = s.to; else l.push([s.from, s.to, v] as Detail);
      }
      details[k] = l;
    }
    let ascend = 0, descend = 0; for (let i = 1; i < pts.length; i++) { const d = pts[i]![2] - pts[i - 1]![2]; if (d > 0) ascend += d; else descend -= d; }
    return {
      distance: Math.round(distance * 1000) / 1000, time, ascend, descend, weight: legs.reduce((n, l) => n + l.weight, 0), details, points: { coordinates: q.calc_points === false ? [] : pts }, instructions: q.instructions === false ? [] : this.steps(spans, pts.length - 1, legs.length),
      snapped_waypoints: { coordinates: [legs[0]!.from, ...legs.map((l) => l.to)].map((s) => [...s.point, s.z] as [number, number, number]) },
    };
  }

  /** When to announce a turn, following GraphHopper's InstructionsFromEdges so both engines guide alike. */
  private sign(from: number, to: number, visible: number[], open: number[]): number | null {
    const g = this.g, col = (k: string) => g.attributes.indexOf(k), at = (arc: number, k: string) => g.combos[g.combo(arc) >= 0 ? g.combo(arc) : g.combo(arc ^ 1)]![col(k)];
    const name = (a: number) => g.names[g.name[a >> 1]!]!, same = (x: string, y: string) => x !== '' && x === y, speed = (a: number) => at(a, 'car_average_speed') as number, sort = (a: number) => `${String(at(a, 'road_class'))}${String(at(a, 'road_class_link'))}`;
    const d = (g.turnAngle(from, to) * Math.PI) / 180, a = Math.abs(d), sign = a < 0.2 ? 0 : (d < 0 ? -1 : 1) * (a < 0.8 ? 1 : a < 1.8 ? 2 : 3);
    const slower = (f: number) => Math.abs(speed(from) - speed(to)) < 1 && Math.round(Math.max(-1, ...open.map(speed)) * f) < Math.round(speed(from));
    // one road dividing into two carriageways, or two joining, is not a turn
    const split = () => same(name(from), name(to)) && sort(from) === sort(to) && visible.some((o) => name(o) === name(from) && sort(o) === sort(from) && (g.combo(o) < 0 || g.combo(o ^ 1) < 0) && (g.combo(to ^ 1) < 0 || g.combo(from ^ 1) < 0));
    if (!open.length) return Math.abs(sign) > 1 && visible.length && !split() ? sign : null;
    if (Math.abs(sign) > 1) return (same(name(from), name(to)) && slower(2)) || split() ? null : sign;
    const other = open.find((o) => Math.abs(g.turnAngle(from, o)) * Math.PI / 180 < 0.8);
    if (other !== undefined && (!same(name(from), name(to)) || same(name(other), name(from)) || !slower(1))) {
      if (['MOTORWAY', 'TRUNK', 'PRIMARY', 'SECONDARY', 'TERTIARY'].includes(String(at(to, 'road_class'))) && sort(to) === sort(from) && sort(other) !== sort(from)) return null;
      const od = (g.turnAngle(from, other) * Math.PI) / 180;
      if (a < 0.1 && Math.abs(od) > 0.15 && same(name(from), name(to))) return null;
      return od < d ? 7 : -7;
    }
    return !slower(1) && (a > 0.4 || (!same(name(from), name(to)) && open.some((o) => same(name(o), name(from)) || sort(o) === sort(from)))) ? sign : null;
  }

  private steps(spans: { arc: number; from: number; to: number; m: number; ms: number; leg: number }[], end: number, legs: number) {
    const g = this.g, rb = g.attributes.indexOf('roundabout');
    const val = (arc: number, i: number) => g.combos[g.combo(arc)]?.[i], round = (a: number) => val(a, rb) === true, name = (a: number) => g.names[g.name[a >> 1]!]! || g.names[g.ref[a >> 1]!]!;
    const out: { text: string; sign: number; street_name: string; distance: number; time: number; interval: [number, number]; exit_number?: number }[] = []; let turnedAt = -1e9, turnedFrom = '', run = 0;
    const start = (sign: number, arc: number, at: number, exit?: number) => { out.push({ text: '', sign, street_name: name(arc), distance: 0, time: 0, interval: [at, at], ...(exit ? { exit_number: exit } : {}) }); };
    spans.forEach((s, i) => {
      const p = spans[i - 1];
      if (!p) start(round(s.arc) ? 6 : 0, s.arc, s.from);
      else if (p.leg !== s.leg) { out.push({ text: '', sign: 5, street_name: '', distance: 0, time: 0, interval: [s.from, s.from] }); start(0, s.arc, s.from); }
      else {
        // roads that meet here: `visible` can be seen, `open` can also be driven into
        const n = g.tail(s.arc), visible: number[] = []; for (let k = g.outAt[n]!; k < g.outAt[n + 1]!; k++) { const a = g.out[k]!, h = g.head(a); if (a >> 1 !== s.arc >> 1 && a >> 1 !== p.arc >> 1 && h !== g.tail(p.arc) && h !== g.head(s.arc)) visible.push(a); }
        const open = visible.filter((a) => g.combo(a) >= 0);
        const last = out[out.length - 1]!;
        if (round(s.arc)) { if (!round(p.arc)) { start(6, s.arc, s.from); out[out.length - 1]!.exit_number = open.some((a) => !round(a)) ? 1 : 0; } else if (open.some((a) => !round(a))) last.exit_number = (last.exit_number ?? 0) + 1; }
        else if (round(p.arc)) { last.exit_number = (last.exit_number ?? 0) + 1; last.street_name = name(s.arc); }
        else if (s.arc >> 1 === p.arc >> 1) { start(-8, s.arc, s.from); turnedAt = run; }
        else {
          const sign = this.sign(p.arc, s.arc, visible, open);
          if (!sign) { /* follow the road; the server sometimes adds a 'continue' here, which asks nothing of the driver */ }
          else if (Math.abs(sign) >= 2 && Math.abs(sign) <= 3 && run - turnedAt < 45 && Math.sign(last.sign) === Math.sign(sign) && Math.abs(last.sign) >= 2 && Math.abs(last.sign) <= 3 && turnedFrom === name(s.arc)) { last.sign = 8 * Math.sign(sign); last.street_name = name(s.arc); }
          else { start(sign, s.arc, s.from); turnedAt = run; turnedFrom = name(p.arc); }
        }
      }
      run += s.m; const c = out[out.length - 1]!; c.distance += s.m; c.time += s.ms; c.interval[1] = s.to;
    });
    void legs; out.push({ text: '', sign: 4, street_name: '', distance: 0, time: 0, interval: [end, end] });
    return out;
  }
}
const loops = (l: Leg) => new Set(l.pieces.map((p) => p.arc)).size < l.pieces.length || l.pieces.some((p, i) => l.pieces[i + 1] && l.pieces[i + 1]!.arc === (p.arc ^ 1));

class Heap {
  private k: number[] = []; private v: number[] = [];
  push(key: number, val: number) { const k = this.k, v = this.v; let i = k.length; k.push(key); v.push(val); while (i) { const p = (i - 1) >> 1; if (k[p]! <= key) break; k[i] = k[p]!; v[i] = v[p]!; i = p; } k[i] = key; v[i] = val; }
  pop(): number {
    const k = this.k, v = this.v; if (!k.length) return -1; const top = v[0]!, key = k.pop()!, val = v.pop()!, n = k.length; if (!n) return top;
    let i = 0; for (;;) { let c = 2 * i + 1; if (c >= n) break; if (c + 1 < n && k[c + 1]! < k[c]!) c++; if (k[c]! >= key) break; k[i] = k[c]!; v[i] = v[c]!; i = c; } k[i] = key; v[i] = val; return top;
  }
}
