import type { FeatureType, Instruction, Lang, LngLat, Route } from './types.ts';
import { angleDiff, bearing, cumulative, project } from './geo.ts';

export interface Fix { point: LngLat; accuracyM?: number; speedMs?: number | null; heading?: number | null; time: number }
export interface NavState {
  along: number;
  snapped: LngLat;
  heading: number;
  remainingM: number;
  remainingMs: number;
  next: Instruction | null;
  after: Instruction | null;
  toNextM: number;
  speedKmh: number | null;
  limitKmh: number | null;
  offRoute: boolean;
  arrived: boolean;
  say: string[];
}
const ALERTS: Partial<Record<FeatureType, { ar: string; en: string; m: number }>> = {
  bridge: { ar: 'جسر أمامك', en: 'Bridge ahead', m: 350 }, tunnel: { ar: 'نفق أمامك', en: 'Tunnel ahead', m: 350 }, bump: { ar: 'مطب أمامك', en: 'Speed bump ahead', m: 150 },
  flood: { ar: 'موقع تجمع مياه مسجل أمامك', en: 'Recorded water-prone spot ahead', m: 400 }, unpaved: { ar: 'طريق غير معبد أمامك', en: 'Unpaved road ahead', m: 400 },
};
export function spokenDistance(m: number, lang: Lang): string {
  if (m >= 950) { const km = Math.round(m / 100) / 10; return lang === 'ar' ? (km === 1 ? 'كيلومتر واحد' : km === 2 ? 'كيلومترين' : `${km} كيلومتر`) : `${km} kilometer${km === 1 ? '' : 's'}`; }
  const r = Math.max(10, Math.round(m / 50) * 50 || Math.round(m / 10) * 10);
  return lang === 'ar' ? `${r} متر` : `${r} meters`;
}

/** Pure turn-by-turn state machine: feed it GPS fixes, it returns what to show and say. No DOM, so it also runs in native shells. */
export class Navigator {
  private cum: number[];
  private timeAt: number[]; // ms from start at each point
  private along = 0;
  private index = 0;
  private bad = 0;
  private jumps = 0; // phones often send one old, cached position first: so a leap along the route needs a second fix to confirm it
  private first = true;
  private spoken = new Set<string>();
  private routeLimit: { to: number; v: number | null }[];
  readonly route: Route;
  readonly lang: Lang;
  constructor(route: Route, lang: Lang) {
    this.route = route;
    this.lang = lang;
    this.cum = cumulative(route.points);
    this.timeAt = new Array(route.points.length).fill(0);
    let t = 0;
    for (const i of route.instructions) {
      const d = Math.max(1, this.cum[i.to]! - this.cum[i.from]!);
      for (let k = i.from; k <= i.to; k++) this.timeAt[k] = t + (i.timeMs * (this.cum[k]! - this.cum[i.from]!)) / d;
      t += i.timeMs;
    }
    this.routeLimit = (route.details.max_speed ?? []).map(([, to, v]) => ({ to, v: typeof v === 'number' && v < 250 ? v : null }));
  }

  update(fix: Fix): NavState {
    const { points } = this.route, total = this.cum[this.cum.length - 1]!;
    // search near the last known position first so parallel or crossing parts of the route do not capture the position
    let to = this.index;
    while (to < points.length - 1 && this.cum[to]! < this.along + 1200) to++;
    let from = this.index;
    while (from > 0 && this.cum[from]! > this.along - 60) from--;
    let pr = project(points, this.cum, fix.point, from, to + 1);
    if (pr.distance > 80) { const g = project(points, this.cum, fix.point); if (g.distance < 30) { if (++this.jumps > 1) pr = g; } else this.jumps = 0; } else this.jumps = 0;
    if (this.first && pr.along > 500) pr = { ...pr, along: this.along, index: this.index }; // not believed yet
    this.first = false;
    const tolerance = Math.max(35, Math.min(80, (fix.accuracyM ?? 10) * 1.5));
    const dir = bearing(points[pr.index]!, points[Math.min(pr.index + 1, points.length - 1)]!);
    const moving = (fix.speedMs ?? 0) > 3;
    const wrongWay = moving && fix.heading != null && pr.distance < tolerance && Math.abs(angleDiff(fix.heading, dir)) > 130;
    if (pr.distance > tolerance || wrongWay) this.bad++; else { this.bad = 0; this.along = pr.along; this.index = pr.index; }
    const offRoute = this.bad >= 3;
    const arrived = total - this.along < 30;

    const ins = this.route.instructions;
    const nextIdx = ins.findIndex((i, k) => k > 0 && this.cum[i.from]! > this.along + 3);
    const next = nextIdx > 0 ? ins[nextIdx]! : null;
    const toNextM = next ? this.cum[next.from]! - this.along : total - this.along;
    const k = this.index, seg = Math.max(1, (this.cum[k + 1] ?? total) - this.cum[k]!);
    const tNow = this.timeAt[k]! + ((this.timeAt[k + 1] ?? this.route.timeMs) - this.timeAt[k]!) * Math.min(1, (this.along - this.cum[k]!) / seg);

    const say: string[] = [];
    const once = (key: string, text: string) => { if (!this.spoken.has(key)) { this.spoken.add(key); say.push(text); } };
    if (!offRoute && next) {
      const fast = (fix.speedMs ?? 14) > 22, L = this.lang;
      for (const [name, m] of [['far', fast ? 2000 : 800], ['mid', fast ? 600 : 250], ['now', fast ? 150 : 50]] as const)
        if (toNextM <= m && toNextM > (name === 'now' ? 0 : m * 0.4)) once(`${nextIdx}-${name}`, name === 'now' ? next.text : L === 'ar' ? `بعد ${spokenDistance(toNextM, L)}، ${next.text}` : `In ${spokenDistance(toNextM, L)}, ${next.text}`);
      this.route.features.forEach((f, i) => { const a = ALERTS[f.type], d = f.alongM - this.along; if (a && d > 0 && d <= a.m) once(`f${i}`, a[L]); });
    }
    if (offRoute) once(`off-${Math.floor(this.along / 50)}`, this.lang === 'ar' ? 'خرجت عن المسار' : 'You left the route');
    return {
      along: this.along, snapped: pr.distance <= tolerance ? pr.point : fix.point, heading: pr.distance <= tolerance ? dir : (fix.heading ?? dir), remainingM: Math.max(0, total - this.along), remainingMs: Math.max(0, this.route.timeMs - tNow),
      next, after: nextIdx > 0 ? (ins[nextIdx + 1] ?? null) : null, toNextM, speedKmh: fix.speedMs == null ? null : Math.round(fix.speedMs * 3.6),
      limitKmh: this.routeLimit.find((l) => l.to > this.index)?.v ?? null, offRoute, arrived, say,
    };
  }
  /** What is left from any position on the route: lets the screen count down between two location fixes. */
  progress(along: number): { along: number; remainingM: number; remainingMs: number; next: Instruction | null; toNextM: number } {
    const total = this.cum.at(-1)!, a = Math.max(0, Math.min(total, along)); let k = this.index;
    while (k > 0 && this.cum[k]! > a) k--;
    while (k < this.cum.length - 2 && this.cum[k + 1]! <= a) k++;
    const t = this.timeAt[k]! + ((this.timeAt[k + 1] ?? this.route.timeMs) - this.timeAt[k]!) * Math.min(1, (a - this.cum[k]!) / Math.max(1, (this.cum[k + 1] ?? total) - this.cum[k]!));
    const next = this.route.instructions.find((i, n) => n > 0 && this.cum[i.from]! > a) ?? null;
    return { along: a, remainingM: total - a, remainingMs: Math.max(0, this.route.timeMs - t), next, toNextM: next ? this.cum[next.from]! - a : total - a };
  }
  /** Stops not reached yet, for rerouting with the same preferences. */
  remainingStops<T extends { point: LngLat }>(stops: T[]): T[] {
    return stops.slice(1).filter((s, i, all) => i === all.length - 1 || project(this.route.points, this.cum, s.point).along > this.along + 40);
  }
}
