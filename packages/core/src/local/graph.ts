import { angleDiff, bearing, meters } from '../geo.ts';
import type { LngLat } from '../types.ts';

/** Region file written by engine/.../RegionExport.java. An "arc" is one direction of an edge: edge * 2, plus 1 when driven b -> a. */
export class LocalGraph {
  bbox: [number, number, number, number]; dataDate: string; attributes: string[]; combos: unknown[][]; names: string[];
  nodes: Int32Array; ends: Int32Array; dist: Int32Array; geoAt: Int32Array; name: Int32Array; ref: Int32Array; fwd: Int32Array; rev: Int32Array; ways: Int32Array; slope: Int8Array; curve: Uint8Array; geo: Uint8Array;
  edges: number;
  /** arcs that leave a node: out[outAt[n] .. outAt[n + 1]], drivable or not */
  outAt: Int32Array; out: Int32Array;
  banned = new Map<number, number[]>(); // arc in -> edges that may not follow
  private orients: Int8Array;
  private grid = new Map<number, number[]>();
  private shapes = new Map<number, Float64Array>();

  constructor(buf: ArrayBuffer) {
    const n = new DataView(buf).getUint32(0, true), h = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 4, n))) as { bbox: [number, number, number, number]; dataDate: string; attributes: string[]; combos: unknown[][]; names: string[]; columns: Record<string, [number, number]> };
    const base = 4 + n, i32 = (k: string) => new Int32Array(buf, base + h.columns[k]![0], h.columns[k]![1] / 4), u8 = (k: string) => new Uint8Array(buf, base + h.columns[k]![0], h.columns[k]![1]);
    this.bbox = h.bbox; this.dataDate = h.dataDate; this.attributes = h.attributes; this.combos = h.combos.map((c) => c.map((v) => (typeof v === 'string' ? v.toUpperCase() : v))); this.names = h.names;
    this.nodes = i32('nodes'); this.ends = i32('ends'); this.dist = i32('dist'); this.geoAt = i32('geoAt'); this.name = i32('name'); this.ref = i32('ref'); this.fwd = i32('fwd'); this.rev = i32('rev'); this.ways = i32('ways');
    this.slope = new Int8Array(buf, base + h.columns.slope![0], h.columns.slope![1]); this.curve = u8('curve'); this.geo = u8('geo');
    this.edges = this.dist.length; this.orients = new Int8Array(this.edges * 2).fill(-1);
    const count = new Int32Array(this.nodes.length / 2 + 1);
    for (let i = 0; i < this.ends.length; i++) count[this.ends[i]! + 1]!++;
    for (let i = 1; i < count.length; i++) count[i]! += count[i - 1]!;
    this.outAt = count.slice(); this.out = new Int32Array(this.ends.length);
    for (let i = 0; i < this.ends.length; i++) this.out[count[this.ends[i]!]!++] = i; // ends[2e] = a starts arc 2e, ends[2e + 1] = b starts arc 2e + 1
    const t = i32('turns');
    for (let i = 0; i < t.length; i += 3) { const arc = this.ends[t[i]! * 2 + 1] === t[i + 1] ? t[i]! * 2 : t[i]! * 2 + 1, l = this.banned.get(arc); if (l) l.push(t[i + 2]!); else this.banned.set(arc, [t[i + 2]!]); }
    for (let e = 0; e < this.edges; e++) {
      const s = this.shape(e, false); let last = -1;
      for (let i = 3; i < s.length; i += 3) for (const c of cells(s[i - 3]!, s[i - 2]!, s[i]!, s[i + 1]!)) if (c !== last) { const l = this.grid.get(c); if (!l) this.grid.set(c, [e]); else if (l[l.length - 1] !== e) l.push(e); last = c; }
    }
  }
  tail(arc: number) { return this.ends[arc]!; }
  head(arc: number) { return this.ends[arc ^ 1]!; }
  combo(arc: number) { return (arc & 1 ? this.rev : this.fwd)[arc >> 1]!; }
  at(node: number): LngLat { return [this.nodes[node * 2 + 1]! / 1e6, this.nodes[node * 2]! / 1e6]; }
  /** lon, lat, height triples from a to b */
  shape(e: number, keep = true): Float64Array {
    const had = this.shapes.get(e); if (had) return had;
    const g = this.geo; let p = this.geoAt[e]!;
    const next = () => { let v = 0, s = 0, b; do { b = g[p++]!; v |= (b & 127) << s; s += 7; } while (b & 128); return v >>> 0; }, zig = () => { const v = next(); return (v >>> 1) ^ -(v & 1); };
    const n = next(), a = this.ends[e * 2]!, out = new Float64Array(n * 3); let y = this.nodes[a * 2]!, x = this.nodes[a * 2 + 1]!, z = 0;
    for (let i = 0; i < n; i++) { y += zig(); x += zig(); z += zig(); out[i * 3] = x / 1e6; out[i * 3 + 1] = y / 1e6; out[i * 3 + 2] = z / 10; }
    if (keep) { if (this.shapes.size > 20000) this.shapes.clear(); this.shapes.set(e, out); }
    return out;
  }
  line(arc: number): [number, number, number][] {
    const s = this.shape(arc >> 1), out: [number, number, number][] = [];
    for (let i = 0; i < s.length; i += 3) out.push([s[i]!, s[i + 1]!, s[i + 2]!]);
    return arc & 1 ? out.reverse() : out;
  }
  /** compass bearing when leaving the tail / arriving at the head */
  bearingOut(arc: number) { const l = this.line(arc); return bearing([l[0]![0], l[0]![1]], [l[1]![0], l[1]![1]]); }
  bearingIn(arc: number) { return (this.bearingOut(arc ^ 1) + 180) % 360; }
  /** The server keeps arrival directions in 12 degree steps; the same rounding here keeps turn rules identical. */
  private orient(arc: number) { const had = this.orients[arc]!; if (had >= 0) return had * 12; const v = Math.round(Math.round(this.bearingIn(arc)) / 12); this.orients[arc] = v; return v * 12; }
  ruleAngle(from: number, to: number) { const o = this.orient(to ^ 1), d = (o >= 180 ? o - 180 : o + 180) - this.orient(from); return d > 180 ? d - 360 : d < -180 ? d + 360 : d; }
  turnAngle(from: number, to: number) { return angleDiff(this.bearingIn(from), this.bearingOut(to)); }
  /** Edges near a point, nearest first ring by ring; stops once `best` is closer than the ring. */
  nearest(p: LngLat, accept: (e: number) => boolean, maxM = 2000): Snap | null {
    const cx = Math.floor(p[0] / CELL), cy = Math.floor(p[1] / CELL), seen = new Set<number>(); let best: Snap | null = null;
    for (let r = 0; r * CELL * 100000 < maxM + 400; r++) {
      if (best && best.distance < (r - 1) * CELL * 100000) break;
      for (let y = cy - r; y <= cy + r; y++) for (let x = cx - r; x <= cx + r; x += y === cy - r || y === cy + r || r === 0 ? 1 : 2 * r) for (const e of this.grid.get(y * 1000003 + x) ?? []) {
        if (seen.has(e)) continue; seen.add(e);
        const s = this.shape(e), kx = 111195 * Math.cos((p[1] * Math.PI) / 180); let along = 0, hit: Snap | null = null, total = 0;
        for (let i = 3; i < s.length; i += 3) {
          const ax = (s[i - 3]! - p[0]) * kx, ay = (s[i - 2]! - p[1]) * 111195, dx = (s[i]! - s[i - 3]!) * kx, dy = (s[i + 1]! - s[i - 2]!) * 111195, l2 = dx * dx + dy * dy, t = l2 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / l2)) : 0, d = Math.hypot(ax + t * dx, ay + t * dy), len = Math.sqrt(l2);
          if (d <= maxM && d < (hit?.distance ?? best?.distance ?? Infinity) - 1e-6) hit = { edge: e, segment: i / 3 - 1, along: total + t * len, share: 0, distance: d, point: [s[i - 3]! + t * (s[i]! - s[i - 3]!), s[i - 2]! + t * (s[i + 1]! - s[i - 2]!)], z: s[i - 1]! + t * (s[i + 2]! - s[i - 1]!), node: -1 };
          total += len;
        }
        along = hit?.along ?? 0;
        if (hit && accept(e)) { hit.share = total ? along / total : 0; if (meters(hit.point, [s[0]!, s[1]!]) < 1) hit.node = this.ends[e * 2]!; else if (meters(hit.point, [s[s.length - 3]!, s[s.length - 2]!]) < 1) hit.node = this.ends[e * 2 + 1]!; best = hit; }
      }
    }
    return best;
  }
}
export interface Snap { edge: number; segment: number; along: number; share: number; distance: number; point: LngLat; z: number; node: number }
const CELL = 0.002;
function cells(x0: number, y0: number, x1: number, y1: number): number[] {
  const out: number[] = [];
  for (let y = Math.floor(Math.min(y0, y1) / CELL); y <= Math.floor(Math.max(y0, y1) / CELL); y++) for (let x = Math.floor(Math.min(x0, x1) / CELL); x <= Math.floor(Math.max(x0, x1) / CELL); x++) out.push(y * 1000003 + x);
  return out;
}
