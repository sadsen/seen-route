import { meters } from '../geo.ts';
import type { LngLat } from '../types.ts';

/** On-device twin of engine/.../PlaceIndex.java: same text rules and scoring, on places.tsv and nodes.tsv of one region. */
export interface LocalPlace { id: string; kind: string; name: string; nameAr: string; nameEn: string; detail: string; lat: number; lon: number }
interface Row extends LocalPlace { weight: number }
export const normalize = (s: string) => s.toLowerCase().replace(/[\u064B-\u065F\u0670\u0640]/g, '').replace(/[أإآٱ]/g, 'ا').replace(/[ىئ]/g, 'ي').replace(/ة/g, 'ه').replace(/ؤ/g, 'و').replace(/[٠-٩]/g, (c) => String(c.charCodeAt(0) - 0x660)).replace(/[^\p{L}\p{Nd}]+/gu, ' ').trim();
const STOP = new Set(['شارع', 'طريق', 'حي', 'street', 'road', 'st', 'rd', 'the']), SERVICE = new Set(['fuel', 'restaurant', 'mosque', 'rest_area', 'hospital', 'workshop', 'lodging', 'supermarket', 'charging', 'cafe', 'toilets']);
const words = (s: string) => normalize(s).split(' ').filter(Boolean).map((t) => (t.length > 4 && t.startsWith('ال') ? t.slice(2) : t));

export class LocalPlaces {
  rows: Row[] = []; private tokens = new Map<string, number[]>(); private sorted: string[] = [];
  nodeCount = 0; private nodes = new Map<number, { type: string; subtype: string; lat: number; lon: number }[]>();
  constructor(places: string, nodes: string) {
    for (const l of places.split('\n')) { const c = l.split('\t'); if (c.length < 9) continue; const i = this.rows.push({ id: c[0]!, kind: c[1]!, lat: Number(c[2]), lon: Number(c[3]), weight: Number(c[4]), name: c[5]!, nameAr: c[6]!, nameEn: c[7]!, detail: c[8]! }) - 1; for (const t of new Set([c[5]!, c[6]!, c[7]!].flatMap(words))) { const a = this.tokens.get(t); if (a) a.push(i); else this.tokens.set(t, [i]); } }
    this.sorted = [...this.tokens.keys()].sort((a, b) => (a < b ? -1 : 1));
    for (const l of nodes.split('\n')) { const c = l.split('\t'); if (c.length < 5) continue; const n = { type: c[0]!, subtype: c[1]!, lat: Number(c[2]), lon: Number(c[3]) }; this.nodeCount++; for (const w of c[4]!.split(',')) if (w) { const a = this.nodes.get(Number(w)); if (a) a.push(n); else this.nodes.set(Number(w), [n]); } }
  }
  search(q: string, near: LngLat | null, limit: number): LocalPlace[] {
    const all = words(q), core = all.filter((t) => !STOP.has(t)), qs = core.length ? core : all;
    for (; qs.length; ) {
      const r = this.match(qs, q, near, limit); if (r.length || qs.length === 1) return r;
      let drop = 0, most = -1; qs.forEach((t, i) => { const n = this.tokens.get(t)?.length ?? Infinity; if (n > most) { most = n; drop = i; } }); qs.splice(drop, 1);
    }
    return [];
  }
  private match(qs: string[], q: string, near: LngLat | null, limit: number): LocalPlace[] {
    let score: Map<number, number> | null = null;
    for (const t of qs) {
      const hit = new Map<number, number>(); let lo = 0, hi = this.sorted.length; while (lo < hi) { const m = (lo + hi) >> 1; if (this.sorted[m]! < t) lo = m + 1; else hi = m; }
      for (let i = lo, n = 0; i < this.sorted.length && this.sorted[i]!.startsWith(t) && n <= 400; i++, n++) { const s = this.sorted[i] === t ? 3 : 1.5; for (const x of this.tokens.get(this.sorted[i]!)!) if (!score || score.has(x)) hit.set(x, Math.max(hit.get(x) ?? 0, s)); }
      if (score) for (const [k, v] of hit) hit.set(k, v + score.get(k)!);
      if (!hit.size) return []; score = hit;
    }
    const full = normalize(q), list = [...score!].map(([i, v]) => { const p = this.rows[i]!; let s = v + p.weight * 0.4; if ([p.name, p.nameAr, p.nameEn].some((x) => normalize(x) === full)) s += 4; if (near) s -= Math.log10(1 + meters(near, [p.lon, p.lat]) / 1000) * 2.2; return { p, s }; }).sort((a, b) => b.s - a.s);
    const seen = new Set<string>(), out: LocalPlace[] = [];
    for (const { p } of list) { const k = `${p.name}${p.kind}${Math.round(p.lat * 50)},${Math.round(p.lon * 50)}`; if (!seen.has(k)) { seen.add(k); out.push(p); } if (out.length >= limit) break; }
    return out;
  }
  private of(kinds: string[]) { const k = new Set(kinds), sc = k.has('scenic'), sv = k.has('service'); return this.rows.filter((p) => k.has(p.kind) || (sv && SERVICE.has(p.kind)) || (sc && ['viewpoint', 'attraction', 'park'].includes(p.kind))); }
  near(kinds: string[], at: LngLat, radius: number) { return this.of(kinds).map((p) => ({ ...p, offsetM: Math.round(meters(at, [p.lon, p.lat])) })).filter((p) => p.offsetM <= radius).sort((a, b) => a.offsetM - b.offsetM).slice(0, 60); }
  corridor(points: LngLat[], kinds: string[], radius: number) {
    const cum = [0]; for (let i = 1; i < points.length; i++) cum.push(cum[i - 1]! + meters(points[i - 1]!, points[i]!));
    const pad = radius / 90000, xs = points.map((p) => p[0]), ys = points.map((p) => p[1]), x0 = Math.min(...xs) - pad, x1 = Math.max(...xs) + pad, y0 = Math.min(...ys) - pad, y1 = Math.max(...ys) + pad, out = [];
    for (const p of this.of(kinds)) {
      if (p.lon < x0 || p.lon > x1 || p.lat < y0 || p.lat > y1) continue; let bd = Infinity, ba = 0; const kx = 111195 * Math.cos((p.lat * Math.PI) / 180);
      for (let i = 1; i < points.length; i++) { const a = points[i - 1]!, b = points[i]!, ax = (a[0] - p.lon) * kx, ay = (a[1] - p.lat) * 111195, dx = (b[0] - a[0]) * kx, dy = (b[1] - a[1]) * 111195, l2 = dx * dx + dy * dy, t = l2 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / l2)) : 0, d = Math.hypot(ax + t * dx, ay + t * dy); if (d < bd) { bd = d; ba = cum[i - 1]! + t * (cum[i]! - cum[i - 1]!); } }
      if (bd <= radius) out.push({ ...p, offsetM: Math.round(bd), alongM: Math.round(ba) });
    }
    return out.sort((a, b) => a.alongM - b.alongM).slice(0, 2000);
  }
  annotate(points: LngLat[], ways: [number, number, unknown][]) {
    const cum = [0]; for (let i = 1; i < points.length; i++) cum.push(cum[i - 1]! + meters(points[i - 1]!, points[i]!));
    const seen = new Set<object>(), out: { type: string; subtype: string; lat: number; lon: number; alongM: number }[] = [];
    for (const [from, to, way] of ways) for (const n of this.nodes.get(Number(way)) ?? []) for (let i = Math.max(0, from); i < Math.min(to, points.length - 1) && !seen.has(n); i++) {
      const a = points[i]!, b = points[i + 1]!, kx = 111200 * Math.cos((a[1] * Math.PI) / 180), dx = (b[0] - a[0]) * kx, dy = (b[1] - a[1]) * 111200, px = (n.lon - a[0]) * kx, py = (n.lat - a[1]) * 111200, l2 = dx * dx + dy * dy, t = l2 ? Math.max(0, Math.min(1, (px * dx + py * dy) / l2)) : 0;
      if (Math.hypot(px - t * dx, py - t * dy) <= 4) { seen.add(n); out.push({ ...n, alongM: Math.round(cum[i]! + t * (cum[i + 1]! - cum[i]!)) }); }
    }
    return out.sort((a, b) => a.alongM - b.alongM);
  }
}
