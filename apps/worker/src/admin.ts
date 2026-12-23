import { Hono, type Context } from 'hono';
import { ValidationError, validate as v } from './core.ts';
import { HttpError, type AppEnv, type User } from './env.ts';
import { need, publicHttps } from './security.ts';
import { DEFAULTS, dropSettingsCache, getSettings, type Settings } from './settings.ts';
import { engineOf } from './index.ts';

export const admin = new Hono<AppEnv>();
type C = Context<AppEnv>;
const audit = (c: C, action: string, detail = '') => c.env.DB.prepare('INSERT INTO audit (at, user_id, action, detail) VALUES (?,?,?,?)').bind(Date.now(), c.get('user')!.id, action, detail.slice(0, 500));
admin.use('*', need('admin', 'reviewer'));
const adminOnly = need('admin');

admin.get('/overview', async (c) => {
  const s = await getSettings(c.env), db = c.env.DB, t0 = Date.now();
  let engine: Record<string, unknown>;
  try { const m = await engineOf(c.env, s).meta(); engine = { ok: true, ms: Date.now() - t0, ...m }; } catch (e) { engine = { ok: false, error: (e as Error).message.slice(0, 200) }; }
  const [reports, users, usage, errors] = await db.batch([
    db.prepare('SELECT status, COUNT(*) AS n FROM reports GROUP BY status'), db.prepare('SELECT COUNT(*) AS n FROM users'),
    db.prepare('SELECT day, metric, n FROM usage WHERE day >= ? ORDER BY day').bind(new Date(Date.now() - 30 * 86400000).toISOString().slice(0, 10)), db.prepare('SELECT COUNT(*) AS n FROM errors WHERE at > ?').bind(Date.now() - 86400000),
  ]);
  const today = new Date().toISOString().slice(0, 10), rows = usage!.results as { day: string; metric: string; n: number }[], plans30 = rows.filter((r) => r.metric === 'plan').reduce((a, r) => a + r.n, 0);
  return c.json({ engine, reports: reports!.results, users: (users!.results[0] as { n: number }).n, errors24h: (errors!.results[0] as { n: number }).n, usage: rows, limits: s.limits, today: { plan: rows.find((r) => r.day === today && r.metric === 'plan')?.n ?? 0, search: rows.find((r) => r.day === today && r.metric === 'search')?.n ?? 0 },
    cost: { ...s.costs, estimate30dUsd: s.costs.fixedMonthlyUsd + (plans30 / 1000) * s.costs.perThousandPlansUsd }, feeds: s.feeds.map((f) => ({ id: f.id, purpose: f.purpose, enabled: f.enabled })), ai: !!c.env.AI_PARSER_URL });
});
admin.get('/reports', async (c) => {
  const st = v.oneOf(c.req.query('status') ?? 'pending', 'status', ['pending', 'confirmed', 'rejected'] as const);
  return c.json((await c.env.DB.prepare('SELECT id, type, lat, lon, way_id AS wayId, street, note, source, status, confirmations, created_at AS createdAt, expires_at AS expiresAt, reviewed_at AS reviewedAt FROM reports WHERE status = ? ORDER BY confirmations DESC, created_at DESC LIMIT 200').bind(st).all()).results);
});
admin.post('/reports/:id', async (c) => {
  const b = v.obj(await c.req.json(), 'body'), status = v.oneOf(b.status, 'status', ['pending', 'confirmed', 'rejected'] as const), id = c.req.param('id');
  const [r] = await c.env.DB.batch([c.env.DB.prepare('UPDATE reports SET status = ?, reviewed_by = ?, reviewed_at = ?, updated_at = ? WHERE id = ?').bind(status, c.get('user')!.id, Date.now(), Date.now(), id), audit(c, `report.${status}`, id)]);
  if (!r!.meta.changes) throw new HttpError(404, 'not_found');
  return c.json({ ok: true });
});

admin.get('/settings', adminOnly, async (c) => c.json(await getSettings(c.env)));
admin.put('/settings/:key', adminOnly, async (c) => {
  const key = c.req.param('key') as keyof Settings;
  if (!(key in DEFAULTS)) throw new HttpError(404, 'not_found');
  const value = check(key, await c.req.json());
  await c.env.DB.batch([c.env.DB.prepare('INSERT INTO settings (key, value, updated_at, updated_by) VALUES (?,?,?,?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at, updated_by = excluded.updated_by').bind(key, JSON.stringify(value), Date.now(), c.get('user')!.id), audit(c, 'settings', key)]);
  dropSettingsCache();
  return c.json({ ok: true });
});
admin.delete('/settings/:key', adminOnly, async (c) => { await c.env.DB.batch([c.env.DB.prepare('DELETE FROM settings WHERE key = ?').bind(c.req.param('key')), audit(c, 'settings.reset', c.req.param('key'))]); dropSettingsCache(); return c.json({ ok: true }); });

function check(key: keyof Settings, x: unknown): unknown {
  const list = (): Record<string, unknown>[] => { if (!Array.isArray(x) || x.length > 100) throw new ValidationError(`${key} must be a list`); return x.map((o, i) => v.obj(o, `${key}[${i}]`)); };
  const text = (t: unknown) => { const o = v.obj(t, 'name'); return { ar: v.str(o.ar, 'ar'), en: v.str(o.en, 'en') }; };
  if (key === 'maps') return list().map((o) => { const url = v.str(o.url, 'url', 500); if (!url.startsWith('/tiles/')) publicHttps(url.replace(/[{}]/g, '')); if (!v.str(o.attribution, 'attribution', 400)) throw new ValidationError('attribution is mandatory'); return { id: v.str(o.id, 'id', 40), name: text(o.name), kind: v.oneOf(o.kind, 'kind', ['vector', 'satellite', 'terrain']), type: v.oneOf(o.type, 'type', ['pmtiles', 'raster', 'style', 'dem']), url, attribution: o.attribution, license: v.str(o.license, 'license'), enabled: o.enabled === true, offline: o.offline === true, maxzoom: v.number(o.maxzoom, 'maxzoom', 0, 22) }; });
  if (key === 'routing') return list().map((o) => { const url = v.str(o.url, 'url', 500); if (url) publicHttps(url); return { id: v.str(o.id, 'id', 40), name: v.str(o.name, 'name'), type: v.oneOf(o.type, 'type', ['graphhopper']), url, enabled: o.enabled === true }; });
  if (key === 'feeds') return list().map((o) => ({ id: v.str(o.id, 'id', 40), name: v.str(o.name, 'name'), purpose: v.oneOf(o.purpose, 'purpose', ['traffic', 'closures', 'weather']), type: v.oneOf(o.type, 'type', ['geojson', 'open-meteo']), url: publicHttps(v.str(o.url, 'url', 500)).href, enabled: o.enabled === true, attribution: v.str(o.attribution, 'attribution', 400), license: v.str(o.license, 'license') }));
  if (key === 'obstacles') return list().map((o) => ({ id: v.str(o.id, 'id', 40), name: text(o.name), temporary: o.temporary === true, ttlHours: v.number(o.ttlHours, 'ttlHours', 0, 8760), hazard: o.hazard ? v.oneOf(o.hazard, 'hazard', ['closure', 'works', 'flood']) : undefined, enabled: o.enabled === true }));
  if (key === 'profiles') return list().map((o) => ({ ...v.profile(o), builtin: true }));
  if (key === 'coverage') return list().map((o) => { const b = o.bbox; if (!Array.isArray(b) || b.length !== 4) throw new ValidationError('bbox'); return { name: v.str(o.name, 'name'), bbox: b.map((n) => v.number(n, 'bbox', -180, 180)), features: (Array.isArray(o.features) ? o.features : []).map((f) => v.str(f, 'feature', 40)) }; });
  const o = v.obj(x, key), base = DEFAULTS[key] as Record<string, unknown>;
  return Object.fromEntries(Object.keys(base).map((k) => [k, typeof base[k] === 'boolean' ? o[k] === true : v.number(o[k], k, 0, 1e9)]));
}

admin.get('/users', adminOnly, async (c) => c.json((await c.env.DB.prepare('SELECT id, email, name, role, disabled, created_at AS createdAt FROM users ORDER BY created_at DESC LIMIT 500').all()).results));
admin.patch('/users/:id', adminOnly, async (c) => {
  const id = c.req.param('id'), b = v.obj(await c.req.json(), 'body');
  if (id === c.get('user')!.id) throw new HttpError(409, 'self', 'you cannot change your own role');
  const role = v.oneOf(b.role, 'role', ['user', 'reviewer', 'admin'] as const satisfies User['role'][]), disabled = b.disabled === true ? 1 : 0;
  await c.env.DB.batch([c.env.DB.prepare('UPDATE users SET role = ?, disabled = ? WHERE id = ?').bind(role, disabled, id), ...(disabled ? [c.env.DB.prepare('DELETE FROM sessions WHERE user_id = ?').bind(id)] : []), audit(c, 'user', `${id} ${role} ${disabled}`)]);
  return c.json({ ok: true });
});
admin.get('/errors', adminOnly, async (c) => c.json((await c.env.DB.prepare('SELECT at, path, code, message FROM errors ORDER BY id DESC LIMIT 200').all()).results));
admin.get('/audit', adminOnly, async (c) => c.json((await c.env.DB.prepare('SELECT a.at, u.email, a.action, a.detail FROM audit a LEFT JOIN users u ON u.id = a.user_id ORDER BY a.id DESC LIMIT 200').all()).results));
