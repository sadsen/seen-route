import { Hono, type Context } from 'hono';
import { cors } from 'hono/cors';
import { bodyLimit } from 'hono/body-limit';
import { deleteCookie } from 'hono/cookie';
import { EngineError, GraphHopperEngine, inBbox, optimizeStops, planRequest, planReturn, planRoute, sanitizeCommand, SHORT_HOSTS, ValidationError, validate as v, type LngLat, type PlanRequest } from './core.ts';
import { HttpError, type AppEnv, type Env } from './env.ts';
import { clientKey, hashPassword, limit, loadUser, NATIVE_ORIGINS, need, randomId, safeEqual, sameOrigin, sessionToken, sha256, startSession, throttle } from './security.ts';
import { getSettings, type Settings } from './settings.ts';
import { collectHazards, OpenMeteo } from './live.ts';
import { admin } from './admin.ts';

const app = new Hono<AppEnv>();
type C = Context<AppEnv>;
const later = (c: C, p: Promise<unknown>) => { try { c.executionCtx.waitUntil(p.catch(() => {})); } catch { void p.catch(() => {}); } };
export const count = (c: C, metric: string) => later(c, c.env.DB.prepare('INSERT INTO usage (day, metric, n) VALUES (?, ?, 1) ON CONFLICT(day, metric) DO UPDATE SET n = n + 1').bind(new Date().toISOString().slice(0, 10), metric).run());

app.onError((e, c) => {
  let status = 500, code = 'internal', message = 'unexpected error';
  if (e instanceof HttpError) { status = e.status; code = e.code; message = e.message; }
  else if (e instanceof ValidationError) { status = 422; code = 'invalid_input'; message = e.message; }
  else if (e instanceof EngineError) { status = e.code === 'UNAVAILABLE' ? 502 : 422; code = e.code.toLowerCase(); message = e.code === 'UNAVAILABLE' ? 'routing engine unavailable' : e.message.slice(0, 200); }
  if (status >= 500) {
    console.error(code, e.message);
    // path and code only: no coordinates, addresses or identities in the error log
    later(c as C, c.env.DB.batch([c.env.DB.prepare('INSERT INTO errors (at, path, code, message) VALUES (?,?,?,?)').bind(Date.now(), new URL(c.req.url).pathname, code, e.message.replace(/-?\d+\.\d+/g, '#').slice(0, 300)), c.env.DB.prepare('DELETE FROM errors WHERE at < ?').bind(Date.now() - 30 * 86400000)]));
  }
  return c.json({ error: { code, message } }, status as 500);
});
app.use('/api/*', cors({ origin: (o) => (NATIVE_ORIGINS.includes(o) ? o : null), allowHeaders: ['content-type', 'authorization'], maxAge: 86400 }));
app.use('/api/*', async (c, next) => { await next(); c.header('x-content-type-options', 'nosniff'); if (!c.res.headers.has('cache-control')) c.header('cache-control', 'no-store'); });
app.use('/api/*', bodyLimit({ maxSize: 2 * 1024 * 1024, onError: () => { throw new HttpError(413, 'too_large'); } }), sameOrigin, loadUser);

export function engineOf(env: Env, s: Settings): GraphHopperEngine {
  const r = s.routing.find((x) => x.enabled);
  if (!r) throw new HttpError(502, 'unavailable', 'no routing provider is enabled');
  const key = r.url || env.ENGINE_URL;
  let e = engines.get(key);
  if (!e) engines.set(key, (e = new GraphHopperEngine(key, (u, i) => fetch(u, i), !r.url && env.ENGINE_TOKEN ? { authorization: `Bearer ${env.ENGINE_TOKEN}` } : {})));
  return e;
}
const engines = new Map<string, GraphHopperEngine>();
const body = async (c: C): Promise<Record<string, unknown>> => { try { return v.obj(await c.req.json(), 'body'); } catch (e) { if (e instanceof ValidationError) throw e; throw new HttpError(400, 'bad_json'); } };
const q = (c: C, k: string, min: number, max: number) => v.number(Number(c.req.query(k) ?? NaN), k, min, max);
const at = (c: C): LngLat => [q(c, 'lon', -180, 180), q(c, 'lat', -90, 90)];
async function quota(c: C, metric: string, max: number) {
  const r = await c.env.DB.prepare('SELECT n FROM usage WHERE day = ? AND metric = ?').bind(new Date().toISOString().slice(0, 10), metric).first<{ n: number }>();
  if ((r?.n ?? 0) >= max) throw new HttpError(429, 'daily_quota');
  count(c, metric);
}
function covered(s: Settings, feature: string, p: LngLat): boolean {
  return s.coverage.length === 0 || s.coverage.some((x) => inBbox(p, x.bbox) && x.features.includes(feature));
}

// ---- public configuration ----
app.get('/api/config', async (c) => {
  const s = await getSettings(c.env);
  let engine = null;
  try { engine = await engineOf(c.env, s).meta(); } catch { /* the app shows the engine as unavailable */ }
  return c.json({
    maps: s.maps.filter((m) => m.enabled), obstacles: s.obstacles.filter((o) => o.enabled), profiles: s.profiles, features: { ...s.features, assistantAi: s.features.assistantAi && !!c.env.AI_PARSER_URL }, coverage: s.coverage, engine,
    capabilities: engine ? [...(await engineOf(c.env, s).capabilities())] : [],
    live: { weather: s.feeds.some((f) => f.enabled && f.purpose === 'weather'), traffic: s.feeds.some((f) => f.enabled && f.purpose === 'traffic'), closures: s.feeds.some((f) => f.enabled && f.purpose === 'closures') },
    attributions: [{ name: 'OpenStreetMap', text: '© OpenStreetMap contributors', license: 'ODbL 1.0', url: 'https://www.openstreetmap.org/copyright' }, ...s.maps.filter((m) => m.enabled && m.id !== 'seen').map((m) => ({ name: m.name.en, text: m.attribution, license: m.license })), ...s.feeds.filter((f) => f.enabled).map((f) => ({ name: f.name, text: f.attribution, license: f.license }))],
  });
});

// ---- routing ----
async function prepared(c: C, raw: unknown): Promise<{ req: PlanRequest; s: Settings; failed: string[] }> {
  const s = await getSettings(c.env), req = planRequest(raw);
  await quota(c, 'plan', s.limits.planPerDay);
  const l = await collectHazards(c.env, s, req.stops.map((x) => x.point), req.departAt ? new Date(req.departAt) : new Date(), (req.profile.levels.weather ?? 'allow') !== 'allow');
  return { req: { ...req, hazards: l.hazards, live: l.live }, s, failed: l.failed };
}
app.post('/api/plan', limit('plan', 60), async (c) => {
  const { req, s, failed } = await prepared(c, await body(c));
  if (req.roundTrip && (!s.features.roundTrip || !covered(s, 'roundTrip', req.stops[0]!.point))) throw new HttpError(403, 'feature_off');
  const r = await planRoute(engineOf(c.env, s), req);
  if (failed.length) r.notes.push({ ar: `تعذر الوصول إلى مصادر حية: ${failed.join('، ')}`, en: `Live sources unreachable: ${failed.join(', ')}` });
  return c.json(r);
});
app.post('/api/return', limit('plan', 60), async (c) => {
  const b = await body(c), { req, s } = await prepared(c, b.request);
  const line = b.outbound;
  if (!Array.isArray(line) || line.length < 2 || line.length > 60000) throw new HttpError(422, 'invalid_input', 'outbound');
  return c.json(await planReturn(engineOf(c.env, s), req, line.map((p, i) => v.point(p, `outbound[${i}]`))));
});
app.post('/api/optimize', limit('optimize', 10), async (c) => {
  const { req, s } = await prepared(c, await body(c));
  if (req.stops.length > 12) throw new HttpError(422, 'invalid_input', 'at most 12 stops can be ordered');
  return c.json(await optimizeStops(engineOf(c.env, s), req));
});

// ---- places ----
app.get('/api/search', limit('search', 120), async (c) => {
  const s = await getSettings(c.env), text = v.str(c.req.query('q') ?? '', 'q', 200).trim();
  if (text.length < 2) return c.json([]);
  await quota(c, 'search', s.limits.searchPerDay);
  const near = c.req.query('lat') ? at(c) : null;
  const r = await engineOf(c.env, s).search(text, near, 'ar', 15);
  c.header('cache-control', 'private, max-age=300');
  return c.json(r);
});
app.get('/api/places', limit('search', 120), async (c) => c.json(await engineOf(c.env, await getSettings(c.env)).near(v.str(c.req.query('kinds') ?? '', 'kinds', 200).split(','), at(c), q(c, 'radius', 10, 50000))));
app.get('/api/street', limit('search', 120), async (c) => c.json(await engineOf(c.env, await getSettings(c.env)).street(at(c))));
app.get('/api/junction', limit('search', 120), async (c) => c.json(await engineOf(c.env, await getSettings(c.env)).junction(at(c))));
app.post('/api/corridor', limit('search', 60), async (c) => {
  const b = await body(c), s = await getSettings(c.env);
  if (!s.features.corridor) throw new HttpError(403, 'feature_off');
  if (!Array.isArray(b.points) || b.points.length < 2 || b.points.length > 60000 || !Array.isArray(b.kinds)) throw new HttpError(422, 'invalid_input');
  return c.json(await engineOf(c.env, s).corridor(b.points.map((p, i) => v.point(p, `points[${i}]`)), b.kinds.slice(0, 20).map((k) => v.str(k, 'kind', 30)), v.number(b.radiusM, 'radiusM', 50, 20000)));
});
app.post('/api/weather', limit('weather', 20), async (c) => {
  const s = await getSettings(c.env), f = s.feeds.find((x) => x.enabled && x.type === 'open-meteo');
  if (!f) throw new HttpError(501, 'no_source', 'no weather source is enabled');
  const b = await body(c);
  if (!Array.isArray(b.points)) throw new HttpError(422, 'invalid_input');
  const pts = b.points.slice(0, 20).map((p, i) => { const o = v.obj(p, `points[${i}]`); return { at: v.point(o.at, 'at'), time: v.str(o.time, 'time', 40) }; });
  const w = new OpenMeteo(f.url);
  try { return c.json({ samples: await w.sample(pts), attribution: w.attribution }); } catch { throw new HttpError(502, 'source_down'); }
});
/** Follows short map links. Only well-known map hosts, headers only. */
app.get('/api/expand', limit('expand', 20), async (c) => {
  let u = new URL(v.str(c.req.query('url') ?? '', 'url', 500));
  const okHost = (h: string) => [...SHORT_HOSTS, 'google.com', 'maps.google.com', 'www.google.com', 'maps.apple.com', 'consent.google.com'].some((x) => h === x || h.endsWith(`.${x}`));
  for (let i = 0; i < 5; i++) {
    if (u.protocol !== 'https:' || !okHost(u.hostname)) throw new HttpError(422, 'bad_url');
    let r: Response;
    try { r = await fetch(u.href, { redirect: 'manual', signal: AbortSignal.timeout(6000) }); } catch { throw new HttpError(502, 'source_down'); }
    const next = r.headers.get('location');
    if (!next) break;
    u = new URL(next, u);
  }
  return c.json({ url: u.href });
});
app.post('/api/parse', limit('parse', 15), async (c) => {
  const s = await getSettings(c.env);
  if (!s.features.assistantAi || !c.env.AI_PARSER_URL) throw new HttpError(501, 'no_source', 'no external language provider is configured');
  const b = await body(c), text = v.str(b.text, 'text', 500);
  let r: Response;
  try { r = await fetch(c.env.AI_PARSER_URL, { method: 'POST', signal: AbortSignal.timeout(15000), headers: { 'content-type': 'application/json', ...(c.env.AI_PARSER_KEY ? { authorization: `Bearer ${c.env.AI_PARSER_KEY}` } : {}) }, body: JSON.stringify({ text, lang: b.lang === 'en' ? 'en' : 'ar', schema: 'seen-command-v1' }) }); } catch { throw new HttpError(502, 'source_down'); }
  if (!r.ok) throw new HttpError(502, 'source_down');
  count(c, 'ai');
  return c.json(sanitizeCommand(await r.json()));
});

// ---- reports ----
const REPORT = 'id, type, lat, lon, way_id AS wayId, street, note, source, status, confirmations, created_at AS createdAt, expires_at AS expiresAt';
app.get('/api/reports', limit('search', 120), async (c) => {
  const b: [number, number, number, number] = [q(c, 'w', -180, 180), q(c, 's', -90, 90), q(c, 'e', -180, 180), q(c, 'n', -90, 90)];
  const r = await c.env.DB.prepare(`SELECT ${REPORT} FROM reports WHERE status != 'rejected' AND (expires_at IS NULL OR expires_at > ?) AND lon BETWEEN ? AND ? AND lat BETWEEN ? AND ? ORDER BY created_at DESC LIMIT 300`).bind(Date.now(), b[0], b[2], b[1], b[3]).all();
  return c.json(r.results);
});
app.post('/api/reports', limit('report', 10), async (c) => {
  const s = await getSettings(c.env);
  if (!s.features.reports) throw new HttpError(403, 'feature_off');
  const b = await body(c), type = s.obstacles.find((o) => o.enabled && o.id === b.type);
  if (!type) throw new HttpError(422, 'invalid_input', 'unknown report type');
  const p = v.point(b.point, 'point'), note = v.str(b.note ?? '', 'note', 500).trim(), now = Date.now(), voter = c.get('user')?.id ?? (await clientKey(c, 'voter'));
  await throttle(c.env, await clientKey(c, 'report'), 40, 86400);
  let street: { name?: string; wayId?: number; distanceM?: number } = {};
  try { street = await engineOf(c.env, s).street(p); } catch { /* stored without a road link and visible as such */ }
  const wayId = (street.distanceM ?? 1e9) <= 60 ? (street.wayId ?? null) : null;
  // same kind within ~40 m: count as confirmation, do not store twice
  const d = 40 / 111195, dup = await c.env.DB.prepare(`SELECT id FROM reports WHERE type = ? AND status != 'rejected' AND (expires_at IS NULL OR expires_at > ?) AND lat BETWEEN ? AND ? AND lon BETWEEN ? AND ? LIMIT 1`).bind(type.id, now, p[1] - d, p[1] + d, p[0] - d * 1.1, p[0] + d * 1.1).first<{ id: string }>();
  const expires = type.temporary ? now + type.ttlHours * 3600000 : null;
  if (dup) {
    const vote = await c.env.DB.prepare('INSERT OR IGNORE INTO report_votes (report_id, voter) VALUES (?,?)').bind(dup.id, voter).run();
    if (vote.meta.changes) await c.env.DB.prepare('UPDATE reports SET confirmations = confirmations + 1, updated_at = ?, expires_at = ? WHERE id = ?').bind(now, expires, dup.id).run();
    return c.json({ id: dup.id, duplicate: true, counted: vote.meta.changes > 0 });
  }
  const id = randomId(8);
  await c.env.DB.batch([
    c.env.DB.prepare('INSERT INTO reports (id, type, lat, lon, way_id, street, note, created_at, updated_at, expires_at, user_id) VALUES (?,?,?,?,?,?,?,?,?,?,?)').bind(id, type.id, p[1], p[0], wayId, street.name ?? '', note, now, now, expires, c.get('user')?.id ?? null),
    c.env.DB.prepare('INSERT INTO report_votes (report_id, voter) VALUES (?,?)').bind(id, voter),
  ]);
  return c.json({ id, duplicate: false, wayId, status: 'pending' }, 201);
});

// ---- optional accounts ----
const cred = (b: Record<string, unknown>) => {
  const email = v.str(b.email, 'email', 200).trim().toLowerCase(), password = v.str(b.password, 'password', 200);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new HttpError(422, 'invalid_email');
  return { email, password };
};
app.post('/api/auth/register', limit('auth', 10), async (c) => {
  const s = await getSettings(c.env), b = await body(c), { email, password } = cred(b);
  const setup = typeof b.setupToken === 'string' && !!c.env.ADMIN_SETUP_TOKEN && safeEqual(await sha256(b.setupToken), await sha256(c.env.ADMIN_SETUP_TOKEN));
  if (b.setupToken !== undefined && !setup) { await throttle(c.env, await clientKey(c, 'setup'), 5, 3600); throw new HttpError(403, 'bad_setup_token'); }
  if (!s.features.accounts && !setup) throw new HttpError(403, 'feature_off');
  if (password.length < 10) throw new HttpError(422, 'weak_password', 'use at least 10 characters');
  await throttle(c.env, await clientKey(c, 'register'), 10, 86400);
  if (await c.env.DB.prepare('SELECT 1 FROM users WHERE email = ?').bind(email).first()) throw new HttpError(409, 'email_taken');
  const id = randomId(), salt = randomId(), name = v.str(b.name ?? '', 'name', 80);
  await c.env.DB.prepare('INSERT INTO users (id, email, name, pass_hash, pass_salt, role, created_at) VALUES (?,?,?,?,?,?,?)').bind(id, email, name, await hashPassword(password, salt), salt, setup ? 'admin' : 'user', Date.now()).run();
  return c.json({ token: await startSession(c, id), user: { id, email, name, role: setup ? 'admin' : 'user' } }, 201);
});
app.post('/api/auth/login', limit('auth', 10), async (c) => {
  const { email, password } = cred(await body(c));
  await throttle(c.env, `login:${(await sha256(email)).slice(0, 24)}`, 10, 900);
  const u = await c.env.DB.prepare('SELECT id, email, name, role, pass_hash, pass_salt, disabled FROM users WHERE email = ?').bind(email).first<{ id: string; email: string; name: string; role: string; pass_hash: string; pass_salt: string; disabled: number }>();
  const h = await hashPassword(password, u?.pass_salt ?? 'no-such-user'); // same work whether or not the address exists
  if (!u || !safeEqual(h, u.pass_hash) || u.disabled) throw new HttpError(401, 'bad_credentials');
  return c.json({ token: await startSession(c, u.id), user: { id: u.id, email: u.email, name: u.name, role: u.role } });
});
app.post('/api/auth/logout', async (c) => { const t = sessionToken(c); if (t) await c.env.DB.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(await sha256(t)).run(); deleteCookie(c, 'seen_session', { path: '/' }); return c.json({ ok: true }); });
app.get('/api/me', (c) => c.json({ user: c.get('user') }));
app.delete('/api/me', need(), async (c) => {
  const id = c.get('user')!.id, { password } = cred({ email: c.get('user')!.email, ...(await body(c)) });
  await throttle(c.env, `del:${id}`, 5, 900);
  const u = await c.env.DB.prepare('SELECT pass_hash, pass_salt FROM users WHERE id = ?').bind(id).first<{ pass_hash: string; pass_salt: string }>();
  if (!u || !safeEqual(await hashPassword(password, u.pass_salt), u.pass_hash)) throw new HttpError(401, 'bad_credentials');
  await c.env.DB.batch([
    c.env.DB.prepare('DELETE FROM sync_items WHERE user_id = ?').bind(id), c.env.DB.prepare('DELETE FROM sessions WHERE user_id = ?').bind(id),
    c.env.DB.prepare('UPDATE reports SET user_id = NULL WHERE user_id = ?').bind(id), c.env.DB.prepare('DELETE FROM report_votes WHERE voter = ?').bind(id), c.env.DB.prepare('DELETE FROM users WHERE id = ?').bind(id),
  ]);
  deleteCookie(c, 'seen_session', { path: '/' });
  return c.json({ ok: true });
});

// ---- optional sync: last write wins per record ----
const SYNC_KINDS = ['place', 'route', 'profile', 'vehicle', 'exclusion', 'road', 'entrance', 'rating', 'pref', 'trip'];
app.post('/api/sync', need(), limit('sync', 30), async (c) => {
  const b = await body(c), uid = c.get('user')!.id, since = v.number(b.since ?? 0, 'since', 0, 1e15), items = b.items ?? [];
  if (!Array.isArray(items) || items.length > 500) throw new HttpError(422, 'invalid_input');
  const now = Date.now();
  const stmts = items.map((x, i) => {
    const o = v.obj(x, `items[${i}]`), data = o.deleted === true ? null : JSON.stringify(v.obj(o.data, 'data'));
    if (data && data.length > 400000) throw new HttpError(413, 'too_large');
    // a clock in the future must not win forever
    return c.env.DB.prepare('INSERT INTO sync_items (user_id, kind, id, data, updated_at, seq) VALUES (?1,?2,?3,?4,?5,(SELECT COALESCE(MAX(seq),0)+1 FROM sync_items WHERE user_id = ?1)) ON CONFLICT(user_id, kind, id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at, seq = excluded.seq WHERE excluded.updated_at > sync_items.updated_at')
      .bind(uid, v.oneOf(o.kind, 'kind', SYNC_KINDS), v.str(o.id, 'id', 80), data, Math.min(now, v.number(o.updatedAt, 'updatedAt', 0, 1e15)));
  });
  if (stmts.length) await c.env.DB.batch(stmts);
  const rows = await c.env.DB.prepare('SELECT kind, id, data, updated_at, seq FROM sync_items WHERE user_id = ? AND seq > ? ORDER BY seq LIMIT 500').bind(uid, since).all<{ kind: string; id: string; data: string | null; updated_at: number; seq: number }>();
  const list = rows.results;
  return c.json({ items: list.map((r) => ({ kind: r.kind, id: r.id, updatedAt: r.updated_at, deleted: r.data === null, data: r.data === null ? null : JSON.parse(r.data) })), cursor: list.at(-1)?.seq ?? since, more: list.length === 500 });
});
app.delete('/api/sync', need(), async (c) => { await c.env.DB.prepare('DELETE FROM sync_items WHERE user_id = ?').bind(c.get('user')!.id).run(); return c.json({ ok: true }); });

app.route('/api/admin', admin);
app.get('/api/health', async (c) => { const s = await getSettings(c.env); let engine = false; try { engine = !!(await engineOf(c.env, s).meta()); } catch { /* reported below */ } return c.json({ ok: engine, engine, db: true }, engine ? 200 : 503); });
app.all('/api/*', () => { throw new HttpError(404, 'not_found'); });

// ---- self-hosted tiles (PMTiles over HTTP range requests) ----
app.get('/tiles/:file{[a-z0-9-]+\\.(?:pmtiles|json)}', async (c) => {
  const file = c.req.param('file'), range = c.req.header('range');
  const h = new Headers({ 'accept-ranges': 'bytes', 'access-control-allow-origin': '*', 'access-control-expose-headers': 'content-range, content-length, etag', 'cache-control': 'public, max-age=86400' });
  if (c.env.TILES) {
    const o = await c.env.TILES.get(file, { range: c.req.raw.headers, onlyIf: c.req.raw.headers });
    if (!o) return c.text('not found', 404);
    h.set('etag', o.httpEtag);
    if (!('body' in o)) return new Response(null, { status: 304, headers: h });
    const r = o.range as { offset?: number; length?: number } | undefined;
    if (range && r) { const off = r.offset ?? 0, len = r.length ?? o.size - off; h.set('content-range', `bytes ${off}-${off + len - 1}/${o.size}`); h.set('content-length', String(len)); return new Response(o.body, { status: 206, headers: h }); }
    return new Response(o.body, { headers: h });
  }
  if (!c.env.TILES_ORIGIN) return c.text('no tile storage configured', 404);
  const r = await fetch(`${c.env.TILES_ORIGIN.replace(/\/$/, '')}/${file}`, { headers: range ? { range } : {} });
  for (const k of ['content-range', 'content-length', 'etag']) { const x = r.headers.get(k); if (x) h.set(k, x); }
  return new Response(r.body, { status: r.status, headers: h });
});
app.all('*', (c) => c.env.ASSETS.fetch(c.req.raw));
export default app;
