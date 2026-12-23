import type { Exclusion } from './types.ts';

const toMin = (s: string) => Number(s.slice(0, 2)) * 60 + Number(s.slice(3, 5));

/** Is the exclusion in force at the given moment? Schedules use the user's local clock (tz offset in minutes east of UTC). */
export function isActive(x: Exclusion, at: Date, tzOffsetMin = 180): boolean {
  if (!x.enabled) return false;
  if (!x.permanent && x.expiresAt && new Date(x.expiresAt).getTime() <= at.getTime()) return false;
  if (!x.schedule) return true;
  const local = new Date(at.getTime() + tzOffsetMin * 60000);
  const min = local.getUTCHours() * 60 + local.getUTCMinutes(), day = local.getUTCDay();
  const from = toMin(x.schedule.from), to = toMin(x.schedule.to);
  const on = (d: number) => x.schedule!.days.length === 0 || x.schedule!.days.includes(d);
  if (from <= to) return on(day) && min >= from && min < to;
  return (on(day) && min >= from) || (on((day + 6) % 7) && min < to); // window crosses midnight
}
export const activeExclusions = (list: Exclusion[], at: Date, tz?: number) => list.filter((x) => isActive(x, at, tz));
export const expired = (x: Exclusion, at: Date) => !x.permanent && !!x.expiresAt && new Date(x.expiresAt) <= at;
