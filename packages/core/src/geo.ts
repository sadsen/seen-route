import type { LngLat } from './types.ts';

const R = 111195;
const rad = Math.PI / 180;

export function meters(a: LngLat, b: LngLat): number {
  return Math.hypot((b[0] - a[0]) * R * Math.cos(((a[1] + b[1]) / 2) * rad), (b[1] - a[1]) * R);
}
export function bearing(a: LngLat, b: LngLat): number {
  return (Math.atan2((b[0] - a[0]) * Math.cos(((a[1] + b[1]) / 2) * rad), b[1] - a[1]) / rad + 360) % 360;
}
/** signed smallest difference b-a, -180..180 */
export function angleDiff(a: number, b: number): number {
  return ((b - a + 540) % 360) - 180;
}
export function offset(p: LngLat, bearingDeg: number, m: number): LngLat {
  return [p[0] + (Math.sin(bearingDeg * rad) * m) / (R * Math.cos(p[1] * rad)), p[1] + (Math.cos(bearingDeg * rad) * m) / R];
}
export function circle(c: LngLat, radiusM: number, n = 32): LngLat[] {
  const ring: LngLat[] = Array.from({ length: n }, (_, i) => offset(c, (-i * 360) / n, radiusM));
  ring.push(ring[0]!);
  return ring;
}
export function cumulative(points: LngLat[]): number[] {
  const out = [0];
  for (let i = 1; i < points.length; i++) out.push(out[i - 1]! + meters(points[i - 1]!, points[i]!));
  return out;
}
export interface Projection { point: LngLat; index: number; distance: number; along: number }
/** Nearest position on a polyline. `from`/`to` limit the searched segments. */
export function project(points: LngLat[], cum: number[], p: LngLat, from = 0, to = points.length - 1): Projection {
  let best: Projection = { point: points[0]!, index: 0, distance: Infinity, along: 0 };
  const kx = R * Math.cos(p[1] * rad);
  for (let i = Math.max(0, from); i < Math.min(to, points.length - 1); i++) {
    const a = points[i]!, b = points[i + 1]!;
    const ax = (a[0] - p[0]) * kx, ay = (a[1] - p[1]) * R, dx = (b[0] - a[0]) * kx, dy = (b[1] - a[1]) * R;
    const l2 = dx * dx + dy * dy;
    const t = l2 === 0 ? 0 : Math.max(0, Math.min(1, -(ax * dx + ay * dy) / l2));
    const d = Math.hypot(ax + t * dx, ay + t * dy);
    if (d < best.distance) best = { point: [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])], index: i, distance: d, along: cum[i]! + t * (cum[i + 1]! - cum[i]!) };
  }
  return best;
}
export function pointAt(points: LngLat[], cum: number[], along: number): LngLat {
  if (along <= 0) return points[0]!;
  for (let i = 1; i < points.length; i++) {
    if (cum[i]! >= along) {
      const t = (along - cum[i - 1]!) / Math.max(1e-9, cum[i]! - cum[i - 1]!);
      const a = points[i - 1]!, b = points[i]!;
      return [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])];
    }
  }
  return points[points.length - 1]!;
}
export function inPolygon(p: LngLat, ring: LngLat[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i]!, [xj, yj] = ring[j]!;
    if (yi > p[1] !== yj > p[1] && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
const cross = (o: LngLat, a: LngLat, b: LngLat) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
export function lineHitsPolygon(line: LngLat[], ring: LngLat[]): boolean {
  if (line.some((p) => inPolygon(p, ring))) return true;
  for (let i = 1; i < line.length; i++)
    for (let j = 1; j < ring.length; j++) {
      const a = line[i - 1]!, b = line[i]!, c = ring[j - 1]!, d = ring[j]!;
      if (cross(a, b, c) * cross(a, b, d) < 0 && cross(c, d, a) * cross(c, d, b) < 0) return true;
    }
  return false;
}
/** Polygon around a polyline (flat caps); good enough to clip one part of a street. */
export function buffer(line: LngLat[], widthM: number): LngLat[] {
  const left: LngLat[] = [], right: LngLat[] = [];
  line.forEach((p, i) => {
    const b = i === 0 ? bearing(p, line[1]!) : i === line.length - 1 ? bearing(line[i - 1]!, p) : bearing(line[i - 1]!, line[i + 1]!);
    left.push(offset(p, b - 90, widthM));
    right.push(offset(p, b + 90, widthM));
  });
  const ring = [...left, ...right.reverse()];
  ring.push(ring[0]!);
  return ring;
}
export function bboxOf(points: LngLat[]): [number, number, number, number] {
  const b: [number, number, number, number] = [180, 90, -180, -90];
  for (const [x, y] of points) { b[0] = Math.min(b[0], x); b[1] = Math.min(b[1], y); b[2] = Math.max(b[2], x); b[3] = Math.max(b[3], y); }
  return b;
}
export function inBbox(p: LngLat, b: [number, number, number, number]): boolean {
  return p[0] >= b[0] && p[0] <= b[2] && p[1] >= b[1] && p[1] <= b[3];
}
