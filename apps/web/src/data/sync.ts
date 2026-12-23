import { platform } from '../platform/index.ts';
import { api, sendReport, setBearer } from './api.ts';
import * as db from './db.ts';
import { get, onLocalChange, reload, remove, set, SYNCED, type Kind, type State } from './store.ts';

type User = NonNullable<State['user']>;
const TOKEN = 'seen.token', CURSOR = 'seen.cursor';
/** The session is an HttpOnly cookie on the web; native shells keep a bearer token in app-private storage. */
export async function restoreSession() {
  if (platform.kind !== 'web') setBearer(await platform.kv.get(TOKEN));
  if (!(await platform.kv.get('seen.account'))) return; // no request at all for people without an account
  const r = await api<{ user: User | null }>('GET', '/api/me').catch(() => null);
  if (r) { set({ user: r.user }); if (!r.user) await platform.kv.remove('seen.account'); }
}
export async function signIn(mode: 'login' | 'register', email: string, password: string, setupToken?: string) {
  const r = await api<{ token: string; user: User }>('POST', `/api/auth/${mode}`, { email, password, ...(setupToken ? { setupToken } : {}) });
  if (platform.kind !== 'web') { await platform.kv.set(TOKEN, r.token); setBearer(r.token); }
  await platform.kv.set('seen.account', '1'); await platform.kv.remove(CURSOR);
  // whatever exists locally belongs in the new account's first upload
  await db.putItems((await db.allItems()).filter((x) => SYNCED.includes(x.kind as Kind)).map((x) => ({ ...x, dirty: true })));
  set({ user: r.user });
}
export async function signOut() { await api('POST', '/api/auth/logout', {}).catch(() => {}); await forget(); }
async function forget() { setBearer(null); for (const k of [TOKEN, CURSOR, 'seen.account']) await platform.kv.remove(k); set({ user: null, settings: { ...get().settings, autoSync: false } }); }
export async function deleteAccount(password: string) { await api('DELETE', '/api/me', { password }); await forget(); }
export async function deleteCloudData() { await api('DELETE', '/api/sync'); await platform.kv.remove(CURSOR); }

let running: Promise<{ up: number; down: number }> | null = null;
export const sync = () => (running ??= run().finally(() => { running = null; }));
async function run() {
  let up = 0, down = 0;
  const trips = get().settings.history, dirty = (await db.allItems()).filter((x) => x.dirty && SYNCED.includes(x.kind as Kind) && (trips || x.kind !== 'trip'));
  let cursor = Number((await platform.kv.get(CURSOR)) ?? 0);
  for (let i = 0, more = true; more || i < dirty.length; i += 200) {
    const part = dirty.slice(i, i + 200);
    const r = await api<{ items: { kind: string; id: string; updatedAt: number; deleted: boolean; data: unknown }[]; cursor: number; more: boolean }>('POST', '/api/sync', { since: cursor, items: part.map(({ kind, id, data, updatedAt, deleted }) => ({ kind, id, updatedAt, ...(deleted ? { deleted: true } : { data }) })) });
    const now = new Map((await db.allItems()).map((x) => [`${x.kind}/${x.id}`, x]));
    await db.putItems(part.flatMap((x) => { const c = now.get(`${x.kind}/${x.id}`); return c && c.updatedAt === x.updatedAt ? [{ ...c, dirty: false }] : []; }));
    const fresh = r.items.filter((x) => { const c = now.get(`${x.kind}/${x.id}`); return !c || x.updatedAt > c.updatedAt; });
    await db.putItems(fresh.map((x) => ({ kind: x.kind, id: x.id, data: x.data, updatedAt: x.updatedAt, deleted: x.deleted, dirty: false })));
    up += part.length; down += fresh.length; cursor = r.cursor; more = r.more;
    await platform.kv.set(CURSOR, String(cursor));
  }
  if (down) { const { settings, draft, draftDirty, stops, plan, routeId, locked, view } = get(); await reload(); set({ settings, draft, draftDirty, stops, plan, routeId, locked, view }); }
  return { up, down };
}
let t: ReturnType<typeof setTimeout> | undefined;
export function startAutoSync() {
  const later = () => { clearTimeout(t); t = setTimeout(() => { const s = get(); if (s.user && s.settings.autoSync && s.online) void sync().catch(() => {}); }, 3000); };
  onLocalChange(later);
  const back = async () => { set({ online: true }); for (const o of get().items.outbox) try { await sendReport(o.type, o.point, o.note); remove('outbox', o.id); } catch { break; } later(); };
  addEventListener('online', () => void back()); addEventListener('offline', () => set({ online: false }));
  if (navigator.onLine) void back();
}

// ---- backup file ----
const b64 = (b: Blob) => new Promise<string>((ok, no) => { const r = new FileReader(); r.onload = () => ok(String(r.result)); r.onerror = () => no(r.error); r.readAsDataURL(b); });
export async function exportAll(): Promise<Blob> {
  const items = (await db.allItems()).filter((x) => !x.deleted), photos = await Promise.all((await db.allBlobs()).map(async ([k, b]) => [k, await b64(b)]));
  return new Blob([JSON.stringify({ app: 'seen-route', version: 1, exportedAt: new Date().toISOString(), items, photos })], { type: 'application/json' });
}
export async function importAll(f: Blob): Promise<number> {
  const x = JSON.parse(await f.text()) as { app?: string; version?: number; items?: db.Item[]; photos?: [string, string][] };
  if (x.app !== 'seen-route' || x.version !== 1 || !Array.isArray(x.items)) throw new Error('bad_backup');
  const kinds = [...SYNCED, 'recent', 'tweak', 'session'], ok = x.items.filter((i) => i && kinds.includes(i.kind) && typeof i.id === 'string' && i.data && typeof i.data === 'object');
  await db.putItems(ok.map((i) => ({ kind: i.kind, id: i.id, data: i.data, updatedAt: Date.now(), dirty: true })));
  for (const [k, d] of x.photos ?? []) if (typeof d === 'string' && /^data:image\/(jpeg|png|webp);base64,/.test(d)) { const [h, body] = d.split(',') as [string, string]; await db.putBlob(k, new Blob([Uint8Array.from(atob(body), (c) => c.charCodeAt(0))], { type: h.slice(5).split(';')[0] })); }
  await reload();
  return ok.length;
}
export async function wipeDevice() { await db.wipe(); for (const k of [TOKEN, CURSOR, 'seen.account']) await platform.kv.remove(k); import.meta.env.VITE_TRIAL === '1' ? location.reload() : location.replace('/'); }
