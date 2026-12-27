import { activeExclusions, circle, buffer, expired, mainRoute, meters, parseLink, project, cumulative, shareRoute, sharePlace, type DrivingProfile, type LngLat, type ParsedCommand, type PlanRequest, type PrefId, type Level, type Route, type Stop, type Trip } from '@seen/core';
import { platform } from '../platform/index.ts';
import * as api from './api.ts';
import { BOXED, TRIAL } from '../trial/flag.ts';
import { keepStorage, activeRoute, activeVehicle, get, persistSession, profiles, save, set, toast, tx, uid, type PointPick, type Slot } from './store.ts';

export const errText = (e: unknown): string => {
  const c = e instanceof api.ApiError ? e.code : '';
  const m: Record<string, [string, string]> = {
    offline: ['لا يوجد اتصال. حساب مسار جديد يحتاج إلى الإنترنت، ومساراتك المحفوظة متاحة.', 'You are offline. New routes need a connection; saved routes still work.'],
    unavailable: ['محرك المسارات لا يستجيب الآن. جرّب بعد قليل.', 'The routing engine is not responding. Try again shortly.'],
    out_of_bounds: TRIAL ? ['نسخة التجربة تغطي الرياض فقط، وإحدى النقاط خارجها.', 'This trial covers Riyadh only, and a stop is outside it.'] : ['إحدى النقاط خارج منطقة التغطية (المملكة العربية السعودية).', 'A stop is outside the covered area (Saudi Arabia).'],
    point_not_found: ['لا يوجد طريق مسموح للمركبات قرب إحدى النقاط ضمن قيودك.', 'No permitted road near one of the stops under your constraints.'],
    rate_limited: ['طلبات كثيرة خلال وقت قصير. انتظر دقيقة.', 'Too many requests. Wait a minute.'], daily_quota: ['انتهى حد الاستخدام اليومي للخادم.', 'The server reached its daily limit.'],
    too_complex: ['الحساب أطول من الحد المسموح. خفف القيود أو قصّر الرحلة.', 'The calculation exceeded its limit. Loosen constraints or shorten the trip.'], bad_credentials: ['البريد أو كلمة المرور غير صحيحة.', 'Wrong email or password.'], email_taken: ['البريد مسجل مسبقًا.', 'This email is already registered.'],
    weak_password: ['كلمة المرور يجب ألا تقل عن 10 أحرف.', 'Use at least 10 characters for the password.'], invalid_email: ['صيغة البريد غير صحيحة.', 'That email address is not valid.'], feature_off: ['هذه الميزة موقوفة من إدارة النظام.', 'This feature is turned off by the administrator.'], no_source: ['لا يوجد مصدر بيانات مفعّل لهذه الميزة.', 'No data source is enabled for this.'], bad_setup_token: ['رمز التهيئة غير صحيح.', 'Wrong setup token.'],
  };
  const x = m[c];
  return x ? tx(...x) : tx('حدث خطأ غير متوقع.', 'Something went wrong.');
};

export function planRequestOf(stops: Stop[], draft?: DrivingProfile): PlanRequest {
  const s = get(), profile = draft ?? s.draft, at = s.departAt ? new Date(s.departAt) : new Date(), tz = -at.getTimezoneOffset();
  const roads = s.items.road, disliked = roads.filter((r) => r.feeling === 'dislike');
  const ex = [...activeExclusions(s.items.exclusion, at, tz), ...disliked.map((r) => ({ id: `road-${r.id}`, kind: 'street' as const, name: r.name, level: 'avoid' as const, enabled: true, wayIds: r.wayIds, permanent: true, createdAt: '' }))];
  return { stops, profile, vehicle: s.settings.useVehicle ? activeVehicle(s) : undefined, exclusions: ex, preferredWays: roads.filter((r) => r.feeling === 'like').flatMap((r) => r.wayIds).slice(0, 1500), departAt: at.toISOString(), tzOffsetMin: tz, lang: s.settings.lang };
}
/** Did the user pick this time limit, or is it only the default that came with a built-in profile? */
export const ownBudget = (p: DrivingProfile) => { const d = profiles(get()).find((x) => x.id === p.id && x.builtin); return !d || JSON.stringify(d.budget) !== JSON.stringify(p.budget); };
let ctl: AbortController | null = null;
/** Recomputes with the current preferences. A locked route is never replaced without an explicit request. */
export async function replan(force = false): Promise<void> {
  clearTimeout(t); // a calculation that was still waiting is covered by this one
  const s = get();
  if (s.locked && s.plan && !force) return set({ stale: true });
  if (s.needStart) return;
  if (s.stops.length < 2 && !(s.loop && s.stops.length === 1)) return set({ plan: null, routeId: null, planError: null, stale: false });
  ctl?.abort(); const c = (ctl = new AbortController());
  set({ planning: true, planError: null });
  try {
    const req = planRequestOf(s.stops);
    if (s.loop) { req.stops = s.stops.slice(0, 1); req.roundTrip = s.loop; }
    const plan = await api.plan(req, c.signal);
    set({ plan, planning: false, stale: false, highlight: null, along: [], routeId: mainRoute(plan, ownBudget(req.profile))?.id ?? null });
    void persistSession(true);
  } catch (e) {
    if ((e as Error).name === 'AbortError') return;
    set({ planning: false, planError: errText(e), ...(e instanceof api.ApiError && e.code === 'offline' && s.plan ? { stale: true } : { plan: null, routeId: null }) });
  }
}
export function pickRoute(id: string) { set({ routeId: id, highlight: null }); void persistSession(); }
const pushUndo = () => set((s) => ({ undo: [...s.undo.slice(-29), { stops: s.stops, draft: s.draft }] }));
export function setStops(stops: Stop[], opts: { undoable?: boolean } = {}) { if (opts.undoable !== false) pushUndo(); set({ stops, needStart: false, locked: false }); void persistSession(true); void replan(true); }
export function undo() { const u = get().undo.at(-1); if (!u) return; set((s) => ({ undo: s.undo.slice(0, -1), stops: u.stops, needStart: false, draft: u.draft, locked: false })); void persistSession(true); void replan(true); }

/** Asks the device for its position; the browser or phone shows its own permission question the first time. */
export async function myLocation(): Promise<LngLat | null> {
  if (BOXED) { set({ geo: 'boxed' }); toast(tx('صفحات Claude لا تسمح بقراءة الموقع. اختر نقطة الانطلاق بالبحث أو من الخريطة.', 'Pages inside Claude cannot read the location. Pick a start by searching or on the map.')); return null; }
  try { const f = await platform.geo.current(); set({ me: f, geo: 'granted' }); return f.point; }
  catch (e) { const denied = (e as GeolocationPositionError).code === 1 || (await platform.geo.permission().catch(() => '')) === 'denied'; set({ geo: denied ? 'denied' : 'failed' }); toast(denied ? tx('الموقع محجوب. اسمح بالوصول للموقع من إعدادات المتصفح أو الجهاز، ثم أعد المحاولة.', 'Location is blocked. Allow location access in the browser or device settings, then try again.') : tx('تعذر تحديد موقعك. تأكد من تشغيل خدمة الموقع ثم أعد المحاولة.', 'Could not get your location. Check that location services are on, then try again.'), 'bad'); return null; }
}
/** On opening: a permission given earlier is used at once; otherwise the start field offers to ask for it. */
export async function initLocation() {
  if (BOXED) return set({ geo: 'boxed' });
  const p = await platform.geo.permission().catch(() => 'prompt' as const); set({ geo: p === 'granted' || p === 'denied' ? p : 'prompt' });
  if (p === 'granted') await myLocation();
}
export const HERE = () => tx('موقعي الحالي', 'My current location');
/** Directions to a place. The start is the current location unless the user already chose one; without either, the start field asks for it. */
export async function goTo(p: PointPick, extra: Partial<Stop> = {}) {
  const s = get(), dest: Stop = { point: p.point, name: p.name, ...extra };
  let start: Stop | undefined = s.needStart ? undefined : s.stops[0];
  set({ panel: 'route', sheet: 'half', picked: null, loop: null, pickFor: null, ...(start ? {} : { stops: [dest], needStart: true, plan: null, routeId: null }) });
  remember(p);
  if (!start && !BOXED) { set({ locating: true }); const me = await myLocation(); set({ locating: false }); if (me) start = { point: me, name: HERE() }; }
  if (!start || (!s.stops[0] && get().stops[0] !== dest)) return; // no location, or the user filled the field meanwhile
  setStops([start, dest]);
}
export function addStop(p: PointPick, where: 'start' | 'via' | 'end' = 'via') {
  const s = get(), n: Stop = { point: p.point, name: p.name }, l = [...s.stops];
  if (where === 'start') l.splice(0, s.needStart || !l.length ? 0 : 1, n);
  else if (where === 'end') { if (s.needStart || l.length > 1) l.splice(-1, 1, n); else if (l.length) l.push(n); else return void goTo(p); }
  else if (l.length > 1 || s.needStart) l.splice(l.length - 1, 0, n); else l.push(n);
  set({ panel: 'route', sheet: 'half', picked: null, loop: null, pickFor: null }); remember(p);
  if (s.needStart && where !== 'start') return set({ stops: l });
  set({ needStart: false }); setStops(l);
}
/** Puts a place into one field of the directions box. */
export function fillSlot(slot: Slot, p: PointPick) {
  if (typeof slot !== 'number') return addStop(p, slot);
  set({ panel: 'route', sheet: 'half', picked: null, pickFor: null }); setStops(get().stops.map((x, i) => (i === slot ? { point: p.point, name: p.name } : x)));
}
export async function startHere() { set({ locating: true }); const me = await myLocation(); set({ locating: false }); if (me) addStop({ point: me, name: HERE() }, 'start'); }
/** Drops a mandatory shaping point where the user released the dragged line. */
export function dragRoute(from: LngLat, to: LngLat) {
  const s = get(), r = activeRoute(s); if (!r) return;
  const cum = cumulative(r.points), along = project(r.points, cum, from).along;
  let last = 0;
  const pos = s.stops.map((x, i) => (i === 0 ? 0 : i === s.stops.length - 1 ? Infinity : (last = Math.max(last, project(r.points, cum, x.point).along))));
  const at = pos.findIndex((p) => p > along), l = [...s.stops];
  if (s.loop) return toast(tx('الجولة الدائرية تُعدّل بتغيير المدة أو الاتجاه.', 'Change the length or direction to reshape a loop.'));
  l.splice(at < 0 ? l.length - 1 : at, 0, { point: to, via: true });
  setStops(l);
}
function remember(p: PointPick) { if (get().settings.history && p.name && p.name !== HERE()) save('recent', { id: p.id ?? `${p.point[0].toFixed(5)},${p.point[1].toFixed(5)}`, name: p.name, point: p.point, at: new Date().toISOString() }); }

export function setLevel(id: PrefId, level: Level) {
  pushUndo();
  const s = get(); set({ draft: { ...s.draft, levels: { ...s.draft.levels, [id]: level } }, draftDirty: true, own: null }); keepStorage();
  if (s.settings.learning) save('tweak', { id: uid(), at: new Date().toISOString(), pref: id, level });
  later();
}
export function patchDraft(p: Partial<DrivingProfile>) { set((s) => ({ draft: { ...s.draft, ...p }, draftDirty: true, own: null })); keepStorage(); later(); }
let t: ReturnType<typeof setTimeout> | undefined;
function later() { void persistSession(true); clearTimeout(t); t = setTimeout(() => { if (get().stops.length) void replan(); }, 450); }
export function useProfile(id: string) { const p = profiles(get()).find((x) => x.id === id); if (!p) return; pushUndo(); set({ draft: structuredClone(p), draftDirty: false, own: null }); keepStorage(); later(); }
export function saveDraftAs(name: string) { const s = get(), p: DrivingProfile = { ...s.draft, id: uid(), builtin: false, name: { ar: name, en: name } }; save('profile', p); set({ draft: p, draftDirty: false, own: null }); void persistSession(true); return p; }

// ---- exclusions ----
export async function excludeStreet(p: LngLat, scope: 'street' | 'segment' | 'junction') {
  try {
    const base = { id: uid(), level: 'forbid' as const, enabled: true, permanent: true, createdAt: new Date().toISOString(), source: 'user' as const };
    if (scope === 'junction') { const j = await api.junction(p); save('exclusion', { ...base, kind: 'junction', name: j.names.join(' × ') || tx('تقاطع', 'Junction'), wayIds: j.wayIds, polygon: circle([j.lon, j.lat], 18, 16) }); }
    else { const st = await api.street(p), name = st.name || st.ref || tx('طريق بلا اسم', 'Unnamed road'); save('exclusion', scope === 'street' ? { ...base, kind: 'street', name, wayIds: st.wayIds } : { ...base, kind: 'segment', name, wayIds: [st.wayId], polygon: buffer(st.segment, 12) }); }
    set({ picked: null }); toast(tx('أُضيف إلى قائمة الاستبعاد.', 'Added to your exclusions.'), 'info', { label: tx('إدارة', 'Manage'), run: () => set({ panel: 'exclusions', sheet: 'full' }) });
    void replan();
  } catch (e) { toast(errText(e), 'bad'); }
}
export async function feelStreet(p: LngLat, feeling: 'like' | 'dislike') {
  try { const st = await api.street(p); save('road', { id: String(st.wayId), name: st.name || st.ref || tx('طريق بلا اسم', 'Unnamed road'), feeling, wayIds: st.wayIds, at: st.snapped }); set({ picked: null }); toast(feeling === 'like' ? tx('حُفظ ضمن الطرق المفضلة.', 'Saved to liked roads.') : tx('حُفظ ضمن الطرق غير المرغوبة.', 'Saved to disliked roads.')); void replan(); } catch (e) { toast(errText(e), 'bad'); }
}
export function dropExpired() { const now = new Date(); for (const x of get().items.exclusion) if (expired(x, now) && x.enabled) save('exclusion', { ...x, enabled: false }); }

// ---- sharing & links ----
const origin = () => platform.apiBase || location.origin;
export async function shareStop(p: PointPick, note = '') { const r = await platform.share({ title: p.name || tx('موقع', 'Location'), url: sharePlace(origin(), p.point, p.name, note) }); if (r === 'copied') toast(tx('نُسخ الرابط.', 'Link copied.')); }
export async function shareTrip() { const r = await platform.share({ title: tx('مسار من سين', 'A SEEN route'), url: shareRoute(origin(), get().stops) }); if (r === 'copied') toast(tx('نُسخ الرابط.', 'Link copied.')); }
export async function openLink(text: string): Promise<boolean> {
  let l = parseLink(text);
  if (l?.kind === 'short') try { l = parseLink((await api.expand(l.url)).url); } catch (e) { toast(errText(e), 'bad'); return true; }
  if (!l || l.kind === 'short') return false;
  if (l.kind === 'point') set({ picked: { point: l.point, name: l.name }, panel: 'point', sheet: 'half' });
  else if (l.kind === 'route') { set({ panel: 'route', sheet: 'half', loop: null }); setStops(l.stops); }
  else { const r = await api.search(l.q, get().view.center).catch(() => []); if (!r[0]) { toast(tx('لم يُعثر على الموقع الوارد في الرابط.', 'The place in that link was not found.'), 'bad'); return true; } set({ picked: { point: [r[0].lon, r[0].lat], name: r[0].name }, panel: 'point', sheet: 'half' }); }
  return true;
}

// ---- assistant ----
export async function applyCommand(c: ParsedCommand): Promise<string | null> {
  const s = get();
  const draft: DrivingProfile = { ...s.draft, levels: { ...s.draft.levels, ...c.levels }, ...(c.goal ? { goal: c.goal } : {}), ...(c.budget ? { budget: c.budget } : {}) };
  pushUndo(); set({ draft, draftDirty: true, own: null }); void persistSession(true);
  let dest: PointPick | null = null;
  if (c.destination?.kind === 'saved') { const key = c.destination.key, p = s.items.place.find((x) => x.tag === key); if (!p) return key === 'home' ? tx('لم تحفظ موقع البيت بعد. ابحث عنه أو اضغط مطولًا عليه في الخريطة ثم احفظه «البيت».', 'Home is not saved yet. Find it or long-press it on the map, then save it as Home.') : tx('لم تحفظ موقع العمل بعد.', 'Work is not saved yet.'); dest = p; }
  if (c.destination?.kind === 'search') { const r = await api.search(c.destination.query, s.me?.point ?? s.view.center); if (!r[0]) return tx(`لم أجد «${c.destination.query}» في بيانات الخريطة.`, `“${c.destination.query}” is not in the map data.`); dest = { point: [r[0].lon, r[0].lat], name: r[0].name }; }
  if (c.roundTrip) { const me = s.me?.point ?? (BOXED && s.stops[0] ? null : await myLocation()); if (!me && !s.stops[0]) return tx('حدد نقطة البداية أولًا.', 'Set a starting point first.'); set({ loop: { ...c.roundTrip, seed: 1 }, stops: [s.stops[0] ?? { point: me!, name: HERE() }], panel: 'route', sheet: 'half' }); void replan(true); return null; }
  if (dest) { await goTo(dest, c.side ? { side: c.side } : {}); return null; }
  if (c.side && s.stops.length > 1) { const l = [...s.stops]; l[l.length - 1] = { ...l.at(-1)!, side: c.side }; setStops(l); set({ panel: 'route' }); return null; }
  if (s.stops.length > 1) { set({ panel: 'route', sheet: 'half' }); void replan(true); return null; }
  return tx('طُبقت التفضيلات. اختر وجهتك لحساب المسار.', 'Preferences applied. Pick a destination to get a route.');
}

// ---- trips ----
export function recordTrip(route: Route, startedAt: number, movedM: number, completed: boolean) {
  const s = get(); if (!s.settings.history || movedM < 300) return;
  const from = s.stops[0], to = s.stops.at(-1); if (!from || !to) return;
  const cum = cumulative(route.points), upto = (i: number) => (cum[i] ?? 0) <= movedM;
  save('trip', { id: uid(), startedAt: new Date(startedAt).toISOString(), endedAt: new Date().toISOString(), fromName: from.name ?? '', toName: to.name ?? '', from: from.point, to: to.point, distance: movedM, movingMs: Date.now() - startedAt, plannedMs: route.timeMs, profileId: s.draft.id,
    ways: [...new Set((route.details.osm_way_id ?? []).filter((d) => upto(d[0])).map((d) => Number(d[2])))], streets: route.instructions.filter((i) => upto(i.from)).map((i) => i.street).filter(Boolean), levels: s.draft.levels, completed, line: route.points.filter((_, i) => upto(i) && i % 4 === 0) } satisfies Trip);
}
export const nearHome = (p: LngLat, q: LngLat) => meters(p, q) < 60;
