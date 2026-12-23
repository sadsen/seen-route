import type { CustomModel, Statement } from '../compile.ts';
import { lineHitsPolygon } from '../geo.ts';
import type { LngLat } from '../types.ts';
import type { LocalGraph } from './graph.ts';

/** Evaluates GraphHopper custom models on a LocalGraph, so the on-device engine obeys exactly the rules the server engine gets. */
type Value = number | string | boolean | null;
type Expr = (arc: number, prev: number) => Value;
export const INF = Infinity;

export class Model {
  private g: LocalGraph; private priority: Block[]; private speed: Block[]; private turn: Block[]; private influence: number; private uturn: number;
  private weights: Float64Array; private speeds: Float32Array; private inArea = new Map<string, Map<number, boolean>>();
  private areas = new Map<string, { ring: LngLat[]; box: [number, number, number, number] }>();
  constructor(g: LocalGraph, parts: Partial<CustomModel>[], uturn: number) {
    this.g = g; this.uturn = uturn; this.influence = 0;
    for (const p of parts) { if (p.distance_influence !== undefined) this.influence = p.distance_influence / 1000; for (const f of p.areas?.features ?? []) { const ring = f.geometry.coordinates[0]!, xs = ring.map((c) => c[0]), ys = ring.map((c) => c[1]); this.areas.set(f.id, { ring, box: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)] }); } }
    const all = (k: 'priority' | 'speed' | 'turn_penalty') => blocks(parts.flatMap((p) => p[k] ?? []), (s) => this.compile(s));
    this.priority = all('priority'); this.speed = all('speed'); this.turn = all('turn_penalty');
    this.weights = new Float64Array(g.edges * 2).fill(-1); this.speeds = new Float32Array(g.edges * 2);
  }
  get perMeter() { return this.influence; }
  speedOf(arc: number) { this.weight(arc); return this.speeds[arc]!; }
  weight(arc: number): number {
    const had = this.weights[arc]!; if (had >= 0) return had;
    let w = INF;
    if (this.g.combo(arc) >= 0) {
      const p = run(this.priority, 1, arc, -1), v = run(this.speed, 999, arc, -1), m = this.g.dist[arc >> 1]! / 1000;
      this.speeds[arc] = v; if (p > 0 && v > 0) w = ((m / v) * 3.6) / p + m * this.influence;
    }
    return (this.weights[arc] = w);
  }
  turnCost(from: number, to: number): number {
    if (from >> 1 === to >> 1) return this.uturn;
    if (this.g.banned.get(from)?.includes(to >> 1)) return INF;
    return this.turn.length ? run(this.turn, 0, to, from) : 0;
  }
  private value(name: string, arc: number): Value {
    const g = this.g, e = arc >> 1, r = (arc & 1) * 2;
    switch (name) {
      case 'osm_way_id': return g.ways[e]!; case 'average_slope': return g.slope[e * 4 + r]!; case 'max_slope': return g.slope[e * 4 + r + 1]!; case 'curvature': return g.curve[e]! / 100;
    }
    const i = g.attributes.indexOf(name), c = g.combo(arc); if (i < 0) throw new Error(`unknown attribute ${name}`);
    return c < 0 ? null : (g.combos[c]![i] as Value);
  }
  private compile(text: string): Expr {
    const sets: Set<number>[] = [];
    const src = text.replace(/osm_way_id == \d+(?: \|\| osm_way_id == \d+)+/g, (m) => { sets.push(new Set([...m.matchAll(/\d+/g)].map((x) => Number(x[0])))); return `@${sets.length - 1}`; });
    const tok = src.match(/@\d+|&&|\|\||[=!<>]=|[<>!()*+-]|[A-Za-z_][A-Za-z_0-9]*|\d+(?:\.\d+)?/g) ?? []; let i = 0;
    const g = this.g, attr = new Set([...g.attributes, 'osm_way_id', 'average_slope', 'max_slope', 'curvature']);
    const or = (): Expr => { let a = and(); while (tok[i] === '||') { i++; const x = a, y = and(); a = (c, p) => x(c, p) || y(c, p); } return a; };
    const and = (): Expr => { let a = cmp(); while (tok[i] === '&&') { i++; const x = a, y = cmp(); a = (c, p) => x(c, p) && y(c, p); } return a; };
    const cmp = (): Expr => {
      const a = atom(), op = tok[i]; if (!op || !/^([=!<>]=|[<>])$/.test(op)) return a; i++;
      const b = atom(), n = (v: Value) => (v === null ? INF : (v as number));
      switch (op) { case '==': return (c, p) => a(c, p) === b(c, p); case '!=': return (c, p) => a(c, p) !== b(c, p); case '<': return (c, p) => n(a(c, p)) < n(b(c, p)); case '<=': return (c, p) => n(a(c, p)) <= n(b(c, p)); case '>': return (c, p) => n(a(c, p)) > n(b(c, p)); default: return (c, p) => n(a(c, p)) >= n(b(c, p)); }
    };
    const atom = (): Expr => {
      const t = tok[i++]; if (t === undefined) throw new Error(`bad expression: ${text}`);
      if (t === '(') { const e = or(); if (tok[i++] !== ')') throw new Error(`bad expression: ${text}`); return e; }
      if (t === '!') { const e = atom(); return (c, p) => !e(c, p); }
      if (t === '-') { const e = atom(); return (c, p) => -(e(c, p) as number); }
      if (t[0] === '@') { const s = sets[Number(t.slice(1))]!; return (c) => s.has(g.ways[c >> 1]!); }
      if (/^\d/.test(t)) { const v = Number(t); return () => v; }
      if (t === 'true' || t === 'false') return () => t === 'true';
      if (t === 'Infinity') return () => INF;
      if (t === 'change_angle') return (c, p) => g.ruleAngle(p, c);
      if (t.startsWith('in_')) { const id = t.slice(3); return (c) => this.inside(id, c >> 1); }
      if (t.startsWith('prev_')) { const k = t.slice(5); return (_c, p) => this.value(k, p); }
      if (attr.has(t)) { const k = g.attributes.indexOf(t); if (k >= 0) return (c) => { const x = g.combo(c); return x < 0 ? null : (g.combos[x]![k] as Value); }; return (c) => this.value(t, c); }
      return () => t; // enum constant
    };
    const e = or(); if (i !== tok.length) throw new Error(`bad expression: ${text}`); return e;
  }
  private inside(id: string, e: number): boolean {
    let m = this.inArea.get(id); if (!m) this.inArea.set(id, (m = new Map()));
    let v = m.get(e);
    if (v === undefined) {
      const a = this.areas.get(id)!, s = this.g.shape(e); let x0 = 180, y0 = 90, x1 = -180, y1 = -90; const l: LngLat[] = [];
      for (let i = 0; i < s.length; i += 3) { const x = s[i]!, y = s[i + 1]!; l.push([x, y]); x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
      v = !(x1 < a.box[0] || x0 > a.box[2] || y1 < a.box[1] || y0 > a.box[3]) && lineHitsPolygon(l, a.ring); m.set(e, v);
    }
    return v;
  }
}
type Block = { test: Expr | null; op: 'mul' | 'lim' | 'add'; val: Expr }[];
function blocks(list: Statement[], c: (s: string) => Expr): Block[] {
  const out: Block[] = [];
  for (const s of list) {
    const item = { test: s.else !== undefined ? null : c(s.if ?? s.else_if!), op: s.multiply_by !== undefined ? 'mul' as const : s.limit_to !== undefined ? 'lim' as const : 'add' as const, val: c(String(s.multiply_by ?? s.limit_to ?? s.add)) };
    if (s.if !== undefined) out.push([item]); else out[out.length - 1]!.push(item);
  }
  return out;
}
function run(bs: Block[], v: number, arc: number, prev: number): number {
  for (const b of bs) for (const s of b) if (!s.test || s.test(arc, prev)) { const x = s.val(arc, prev) as number; v = s.op === 'mul' ? v * x : s.op === 'lim' ? Math.min(v, x) : v + x; break; }
  return v;
}
