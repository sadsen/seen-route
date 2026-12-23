import type { Level, LngLat, PrefId } from './types.ts';

/** Recorded locally, only after consent. */
export interface Trip {
  id: string;
  startedAt: string;
  endedAt: string;
  fromName: string;
  toName: string;
  from: LngLat;
  to: LngLat;
  distance: number;
  movingMs: number;
  plannedMs: number;
  profileId: string;
  ways: number[];
  streets: string[];
  levels: Partial<Record<PrefId, Level>>;
  completed: boolean;
  line?: LngLat[]; // simplified track, only used to draw explored roads
}
export interface TripStats { count: number; km: number; hours: number; avgKmh: number; byProfile: Record<string, number>; topStreets: { name: string; n: number }[]; exploredWays: number; frequentWays: number[]; busiestHour: number | null }

export function tripStats(trips: Trip[], tzOffsetMin = 180): TripStats {
  const km = trips.reduce((s, t) => s + t.distance, 0) / 1000, hours = trips.reduce((s, t) => s + t.movingMs, 0) / 3.6e6;
  const tally = <K>(xs: K[]) => { const m = new Map<K, number>(); for (const x of xs) m.set(x, (m.get(x) ?? 0) + 1); return [...m].sort((a, b) => b[1] - a[1]); };
  const ways = tally(trips.flatMap((t) => t.ways)), hour = tally(trips.map((t) => new Date(new Date(t.startedAt).getTime() + tzOffsetMin * 60000).getUTCHours()))[0];
  return {
    count: trips.length, km, hours, avgKmh: hours > 0 ? km / hours : 0, byProfile: Object.fromEntries(tally(trips.map((t) => t.profileId))),
    topStreets: tally(trips.flatMap((t) => [...new Set(t.streets)].filter(Boolean))).slice(0, 10).map(([name, n]) => ({ name, n })),
    exploredWays: ways.length, frequentWays: ways.filter(([, n]) => n >= 3).slice(0, 400).map(([w]) => w), busiestHour: hour?.[0] ?? null,
  };
}
/** One manual change of a preference away from the active profile. */
export interface Tweak { at: string; pref: PrefId; level: Level }
export interface Suggestion { pref: PrefId; level: Level; times: number }
/** Repeated manual changes become a suggestion. Forbidden levels are never proposed or altered automatically. */
export function suggest(tweaks: Tweak[], current: Partial<Record<PrefId, Level>>, min = 3): Suggestion[] {
  const n = new Map<string, number>();
  for (const t of tweaks) if (t.level !== 'forbid') n.set(`${t.pref}|${t.level}`, (n.get(`${t.pref}|${t.level}`) ?? 0) + 1);
  return [...n].filter(([, c]) => c >= min).map(([k, times]) => ({ pref: k.split('|')[0] as PrefId, level: k.split('|')[1] as Level, times }))
    .filter((s) => current[s.pref] !== 'forbid' && (current[s.pref] ?? 'allow') !== s.level).sort((a, b) => b.times - a.times);
}
