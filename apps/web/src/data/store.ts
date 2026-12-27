import { useSyncExternalStore } from 'react';
import { DEFAULT_PROFILES, DEFAULT_VEHICLE, type DrivingProfile, type Exclusion, type Lang, type LngLat, type PlanResult, type Stop, type Trip, type Tweak, type Vehicle, type FeatureType } from '@seen/core';
import type { AppConfig } from './api.ts';
import * as db from './db.ts';

export interface SavedPlace { id: string; name: string; point: LngLat; tag: 'home' | 'work' | 'star'; note?: string }
export interface SavedRoute { id: string; name: string; stops: Stop[]; result: PlanResult; routeId: string; profile: DrivingProfile; savedAt: string }
export interface Road { id: string; name: string; feeling: 'like' | 'dislike'; wayIds: number[]; at: LngLat }
export interface Entrance { id: string; facility: string; gate: string; point: LngLat; kind: 'entrance' | 'parking' | 'dropoff'; side: 'any' | 'right' | 'left'; note: string; photos: string[] }
export interface Rating { id: string; wayId: number; street: string; at: LngLat; scores: Record<string, number>; note: string; date: string }
export interface Recent { id: string; name: string; point: LngLat; at: string }
export interface Region { id: string; name: string; bbox: [number, number, number, number]; tiles: number; bytes: number; date: string }

interface Collections { place: SavedPlace; route: SavedRoute; profile: DrivingProfile; vehicle: Vehicle; exclusion: Exclusion; road: Road; entrance: Entrance; rating: Rating; recent: Recent; trip: Trip; tweak: Tweak & { id: string }; region: Region; outbox: { id: string; type: string; point: LngLat; note: string } }
export type Kind = keyof Collections;
export const SYNCED: Kind[] = ['place', 'route', 'profile', 'vehicle', 'exclusion', 'road', 'entrance', 'rating', 'trip'];

export interface Settings {
  lang: Lang; theme: 'auto' | 'light' | 'dark'; basemap: 'vector' | 'satellite' | 'hybrid' | 'terrain'; threeD: boolean; showService: boolean; showReports: boolean; showExplored: boolean;
  voice: boolean; reroute: 'ask' | 'auto' | 'off'; background: boolean;
  history: boolean; // consent: keep trips and searches
  learning: boolean; // consent: derive suggestions
  autoSync: boolean; vehicleId: string; defaultProfileId: string; onboarded: boolean; useVehicle: boolean; dismissed: string[];
}
export type Panel = 'home' | 'route' | 'analysis' | 'prefs' | 'saved' | 'assistant' | 'more' | 'point' | 'draw' | 'exclusions' | 'vehicles' | 'profiles' | 'trips' | 'along' | 'loop' | 'settings' | 'offline' | 'account' | 'layers' | 'report' | 'rate' | 'entrance' | 'about';
/** A field of the directions box: the start, the destination, an extra stop, or the stop at an index. */
export type Slot = 'start' | 'end' | 'via' | number;
export interface PointPick { point: LngLat; name?: string; id?: string; kind?: string }
export interface State {
  ready: boolean; online: boolean; config: AppConfig | null; settings: Settings; draft: DrivingProfile; draftDirty: boolean; /** The person's own choices, kept while a saved route or a round trip uses others. */ own: { draft: DrivingProfile; draftDirty: boolean } | null;
  items: { [K in Kind]: Collections[K][] };
  panel: Panel; sheet: 'peek' | 'half' | 'full'; picked: PointPick | null; toast: { text: string; tone: 'info' | 'bad'; action?: { label: string; run: () => void } } | null;
  stops: Stop[]; needStart: boolean; locating: boolean; geo: 'unknown' | 'prompt' | 'granted' | 'denied' | 'failed' | 'boxed'; pickFor: Slot | null; departAt: string | null; planning: boolean; plan: PlanResult | null; planError: string | null; routeId: string | null; locked: boolean; stale: boolean; highlight: FeatureType | null;
  undo: { stops: Stop[]; draft: DrivingProfile }[]; loop: { minutes?: number; km?: number; heading?: number; seed: number } | null;
  along: import('@seen/core').Place[]; draw: { mode: 'polygon' | 'circle'; points: LngLat[]; radius: number } | null;
  nav: { simulate: boolean; startedAt: number } | null; me: import('@seen/core').Fix | null; user: { id: string; email: string; name: string; role: string } | null; view: { center: LngLat; zoom: number };
}
export const DEFAULT_SETTINGS: Settings = { lang: 'ar', theme: 'auto', basemap: 'vector', threeD: false, showService: false, showReports: true, showExplored: false, voice: true, reroute: 'ask', background: false, history: false, learning: false, autoSync: false, vehicleId: DEFAULT_VEHICLE.id, defaultProfileId: 'daily', onboarded: false, useVehicle: true, dismissed: [] };
const emptyItems = (): State['items'] => ({ place: [], route: [], profile: [], vehicle: [], exclusion: [], road: [], entrance: [], rating: [], recent: [], trip: [], tweak: [], region: [], outbox: [] });
export const RIYADH: LngLat = [46.6753, 24.7136];
let state: State = {
  ready: false, online: navigator.onLine, config: null, settings: DEFAULT_SETTINGS, draft: DEFAULT_PROFILES[0]!, draftDirty: false, own: null, items: emptyItems(), panel: 'home', sheet: 'half', picked: null, toast: null,
  stops: [], needStart: false, locating: false, geo: 'unknown', pickFor: null, departAt: null, planning: false, plan: null, planError: null, routeId: null, locked: false, stale: false, highlight: null, undo: [], loop: null, along: [], draw: null, nav: null, me: null, user: null, view: { center: RIYADH, zoom: 11 },
};
const subs = new Set<() => void>();
export const get = () => state;
export function set(p: Partial<State> | ((s: State) => Partial<State>)) { state = { ...state, ...(typeof p === 'function' ? p(state) : p) }; subs.forEach((f) => f()); }
export function useStore<T>(sel: (s: State) => T): T { return useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f); }, () => sel(state)); }
export const uid = () => crypto.randomUUID();
export const tx = (ar: string, en: string) => (state.settings.lang === 'ar' ? ar : en);
export const toast = (text: string, tone: 'info' | 'bad' = 'info', action?: NonNullable<State['toast']>['action']) => { const t = { text, tone, action }; set({ toast: t }); setTimeout(() => { if (state.toast === t) set({ toast: null }); }, action ? 9000 : 4500); };

let onChange: () => void = () => {};
export const onLocalChange = (f: () => void) => { onChange = f; };
/** Saves one record locally first; sync (if the user enabled it) picks it up later. */
export function save<K extends Kind>(kind: K, data: Collections[K]) {
  set((s) => { const l = s.items[kind] as Collections[K][], i = l.findIndex((x) => x.id === data.id), n = i < 0 ? [...l, data] : l.map((x, k) => (k === i ? data : x)); return { items: { ...s.items, [kind]: n } }; });
  void db.putItem({ kind, id: data.id, data, updatedAt: Date.now(), dirty: true }).then(onChange).catch(() => toast(tx('تعذر الحفظ على الجهاز. تحقق من المساحة المتاحة.', 'Could not save on this device. Check free space.'), 'bad'));
}
export function remove(kind: Kind, id: string) {
  set((s) => ({ items: { ...s.items, [kind]: (s.items[kind] as { id: string }[]).filter((x) => x.id !== id) } }));
  void (SYNCED.includes(kind) ? db.putItem({ kind, id, data: null, updatedAt: Date.now(), deleted: true, dirty: true }) : db.dropItem(kind, id)).then(onChange);
}
/** Uses other preferences for one trip only: the person's own come back on the next visit. */
export const borrow = (draft: DrivingProfile) => { const s = state; return { draft, draftDirty: false, own: s.own ?? { draft: s.draft, draftDirty: s.draftDirty } }; };
/** Asks the browser once per visit not to clear what was chosen when space runs low. */
let asked = false;
export const keepStorage = () => { if (!asked) { asked = true; void navigator.storage?.persist?.().catch(() => {}); } };
export function setSettings(p: Partial<Settings>) { set((s) => ({ settings: { ...s.settings, ...p } })); void persistSession(true); }

let t: ReturnType<typeof setTimeout> | undefined;
/** `now` for choices the user just made; the rest (map moves) is written at most every 250 ms. */
export function persistSession(now = false) {
  const write = () => { clearTimeout(t); t = undefined; const s = state; return db.putItem({ kind: 'session', id: 'main', updatedAt: Date.now(), data: { settings: s.settings, draft: s.own?.draft ?? s.draft, draftDirty: s.own?.draftDirty ?? s.draftDirty, borrowed: !!s.own, stops: s.needStart ? [] : s.stops, plan: s.plan, planV: PLAN_V, routeId: s.routeId, locked: s.locked, view: s.settings.history ? s.view : undefined } }).catch(() => {}); };
  if (now) return write();
  t ??= setTimeout(write, 250);
}
export async function reload() {
  const rows = await db.allItems(), items = emptyItems() as Record<string, unknown[]>;
  let sess: Partial<State> = {};
  for (const r of rows) { if (r.kind === 'session') sess = (r.data ?? {}) as Partial<State>; else if (!r.deleted && r.kind in items) items[r.kind]!.push(r.data); }
  set({ items: items as unknown as State['items'], settings: { ...DEFAULT_SETTINGS, ...(sess.settings ?? {}) }, ...(sess.draft ? { draft: sess.draft, draftDirty: !!sess.draftDirty } : {}), ...(sess.stops?.length ? { stops: sess.stops, plan: (sess as { borrowed?: boolean }).borrowed && !sess.locked ? null : (sess.plan ?? null), routeId: sess.routeId ?? null, locked: !!sess.locked, stale: !!sess.plan && (sess as { planV?: number }).planV !== PLAN_V } : {}), ...(sess.view ? { view: sess.view } : {}), ready: true });
}
/** Raise when road data or planning change: routes stored by an older version are then calculated again on opening. */
export const PLAN_V = 3;
export const profiles = (s: State) => [...(s.config?.profiles ?? DEFAULT_PROFILES).filter((p) => !s.items.profile.some((x) => x.id === p.id)), ...s.items.profile];
export const vehicles = (s: State): Vehicle[] => (s.items.vehicle.length ? s.items.vehicle : [DEFAULT_VEHICLE]);
export const activeVehicle = (s: State) => vehicles(s).find((v) => v.id === s.settings.vehicleId) ?? vehicles(s)[0]!;
export const activeRoute = (s: State) => s.plan?.routes.find((r) => r.id === s.routeId) ?? null;
