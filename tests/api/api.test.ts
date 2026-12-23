import { beforeAll, describe, expect, it } from 'vitest';
import { DEFAULT_PROFILES } from '../../packages/core/src/index.ts';

const B = 'http://127.0.0.1:8788';
const call = async (method: string, path: string, body?: unknown, token?: string, headers: Record<string, string> = {}) => {
  const r = await fetch(B + path, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { s: r.status, j: (await r.json().catch(() => null)) as any, h: r.headers };
};
const A = [46.5945, 24.7], Z = [46.6352, 24.7], daily = DEFAULT_PROFILES[0]!;
const plan = (x = {}) => call('POST', '/api/plan', { stops: [{ point: A }, { point: Z }], profile: { ...daily, budget: { kind: 'none' } }, lang: 'en', ...x });
let admin = '', user = '', other = '';
beforeAll(async () => {
  admin = (await call('POST', '/api/auth/register', { email: 'admin@example.com', password: 'correct horse 1', setupToken: 'test-setup-token' })).j.token;
  user = (await call('POST', '/api/auth/register', { email: 'u1@example.com', password: 'correct horse 2' })).j.token;
  other = (await call('POST', '/api/auth/register', { email: 'u2@example.com', password: 'correct horse 3' })).j.token;
});

describe('public API', () => {
  it('config exposes sources and licences but no secrets', async () => { const { j } = await call('GET', '/api/config'); expect(j.profiles).toHaveLength(14); expect(j.attributions[0].text).toContain('OpenStreetMap'); expect(JSON.stringify(j)).not.toMatch(/8991|127\.0\.0\.1|test-setup|ENGINE_/); expect(j.live).toEqual({ weather: false, traffic: false, closures: false }); });
  it('plans through the whole stack without an account', async () => { const { s, j } = await plan({ profile: { ...daily, levels: { bridges: 'forbid', tunnels: 'forbid' }, budget: { kind: 'none' } } }); expect(s).toBe(200); expect(j.routes[0].instructions.map((i: any) => i.street)).toContain('Dirt Road'); });
  it('rejects malformed and injected input', async () => {
    expect((await plan({ stops: [{ point: ['x', 1] }, { point: Z }] })).s).toBe(422);
    expect((await plan({ profile: { ...daily, levels: { 'true) || (true': 'forbid' } } })).s).toBe(422);
    expect((await fetch(`${B}/api/plan`, { method: 'POST', body: '{' })).status).toBe(400);
    expect((await call('GET', '/api/nope')).s).toBe(404);
  });
  it('outside the covered area is explained', async () => { const { s, j } = await plan({ stops: [{ point: [10, 50] }, { point: Z }] }); expect(s).toBe(422); expect(j.error.code).toBe('out_of_bounds'); });
  it('search, street, corridor', async () => {
    expect((await call('GET', `/api/search?q=${encodeURIComponent('test fuel')}`)).j[0].name).toBe('Test Fuel');
    expect((await call('GET', '/api/street?lat=24.7&lon=46.605')).j.name).toBe('Bridge Road');
    expect((await call('POST', '/api/corridor', { points: [[46.6, 24.6946], [46.63, 24.6946]], kinds: ['fuel'], radiusM: 300 })).j).toMatchObject([{ kind: 'fuel', name: 'Test Fuel' }]);
  });
  it('expand only follows known map hosts', async () => expect((await call('GET', `/api/expand?url=${encodeURIComponent('https://evil.example/x')}`)).s).toBe(422));
  it('sources that are not configured say so', async () => { expect((await call('POST', '/api/weather', { points: [] })).j.error.code).toBe('no_source'); expect((await call('POST', '/api/parse', { text: 'x' })).j.error.code).toBe('no_source'); });
});

describe('accounts, isolation, privacy', () => {
  it('wrong password and weak password', async () => { expect((await call('POST', '/api/auth/login', { email: 'u1@example.com', password: 'nope nope nope' })).s).toBe(401); expect((await call('POST', '/api/auth/register', { email: 'x@example.com', password: 'short' })).s).toBe(422); expect((await call('POST', '/api/auth/register', { email: 'x@example.com', password: 'long enough 1', setupToken: 'guess' })).s).toBe(403); });
  it('session cookie is HttpOnly + SameSite', async () => { const { h } = await call('POST', '/api/auth/login', { email: 'u1@example.com', password: 'correct horse 2' }); expect(h.get('set-cookie')).toMatch(/HttpOnly/i); expect(h.get('set-cookie')).toMatch(/SameSite=Strict/i); });
  it('sync is per user, newest wins, deletions propagate', async () => {
    const item = (data: any, updatedAt: number, deleted = false) => ({ since: 0, items: [{ kind: 'place', id: 'p1', data, updatedAt, deleted }] });
    await call('POST', '/api/sync', item({ name: 'v2' }, 2000), user);
    const stale = await call('POST', '/api/sync', item({ name: 'v1' }, 1000), user);
    expect(stale.j.items).toMatchObject([{ id: 'p1', data: { name: 'v2' } }]);
    expect((await call('POST', '/api/sync', { since: 0, items: [] }, other)).j.items).toEqual([]);
    expect((await call('POST', '/api/sync', { since: 0, items: [] })).s).toBe(401);
    const del = await call('POST', '/api/sync', item({}, 3000, true), user);
    expect(del.j.items).toMatchObject([{ id: 'p1', deleted: true, data: null }]);
    expect((await call('POST', '/api/sync', { since: del.j.cursor, items: [] }, user)).j.items).toEqual([]);
  });
  it('cross-site writes are refused', async () => expect((await call('POST', '/api/auth/logout', {}, undefined, { origin: 'https://evil.example' })).s).toBe(403));
  it('account deletion removes everything', async () => {
    const t = (await call('POST', '/api/auth/register', { email: 'gone@example.com', password: 'correct horse 9' })).j.token;
    await call('POST', '/api/sync', { since: 0, items: [{ kind: 'pref', id: 'a', data: {}, updatedAt: 1 }] }, t);
    expect((await call('DELETE', '/api/me', { password: 'wrong wrong' }, t)).s).toBe(401);
    expect((await call('DELETE', '/api/me', { password: 'correct horse 9' }, t)).s).toBe(200);
    expect((await call('GET', '/api/me', undefined, t)).j.user).toBeNull();
    expect((await call('POST', '/api/auth/login', { email: 'gone@example.com', password: 'correct horse 9' })).s).toBe(401);
  });
});

describe('reports and administration', () => {
  it('admin endpoints are closed to others', async () => { for (const t of [undefined, user]) for (const p of ['overview', 'reports', 'settings', 'users', 'errors']) expect([401, 403]).toContain((await call('GET', `/api/admin/${p}`, undefined, t)).s); });
  it('a closure influences routing only after review; duplicates merge', async () => {
    const at = [46.605, 24.7], forbid = { profile: { ...daily, levels: { closures: 'forbid' }, budget: { kind: 'none' } } };
    const r = await call('POST', '/api/reports', { type: 'closure', point: at, note: 'x' }, user);
    expect(r.j).toMatchObject({ duplicate: false, wayId: 1000, status: 'pending' });
    expect((await call('POST', '/api/reports', { type: 'closure', point: [46.6051, 24.7] }, other)).j).toMatchObject({ id: r.j.id, duplicate: true, counted: true });
    expect((await call('POST', '/api/reports', { type: 'closure', point: at }, other)).j).toMatchObject({ duplicate: true, counted: false });
    expect((await plan(forbid)).j.routes[0].instructions.map((i: any) => i.street)).toContain('Bridge Road');
    const list = (await call('GET', '/api/admin/reports', undefined, admin)).j; expect(list[0]).toMatchObject({ id: r.j.id, confirmations: 2, street: 'Bridge Road' }); expect(list[0].expiresAt).toBeGreaterThan(Date.now());
    expect((await call('POST', `/api/admin/reports/${r.j.id}`, { status: 'confirmed' }, admin)).s).toBe(200);
    expect((await plan(forbid)).j.routes[0].instructions.map((i: any) => i.street)).not.toContain('Bridge Road');
    await call('POST', `/api/admin/reports/${r.j.id}`, { status: 'rejected' }, admin);
  });
  it('roles, settings validation, coverage switches', async () => {
    const users = (await call('GET', '/api/admin/users', undefined, admin)).j, u = users.find((x: any) => x.email === 'u2@example.com');
    expect((await call('PATCH', `/api/admin/users/${u.id}`, { role: 'reviewer' }, admin)).s).toBe(200);
    expect((await call('GET', '/api/admin/reports', undefined, other)).s).toBe(200); expect((await call('GET', '/api/admin/settings', undefined, other)).s).toBe(403);
    expect((await call('PUT', '/api/admin/settings/feeds', [{ id: 'x', name: 'x', purpose: 'traffic', type: 'geojson', url: 'http://127.0.0.1/', enabled: true, attribution: '', license: '' }], admin)).s).toBe(422);
    const f = (await call('GET', '/api/admin/settings', undefined, admin)).j.features;
    expect((await call('PUT', '/api/admin/settings/features', { ...f, roundTrip: false }, admin)).s).toBe(200);
    expect((await plan({ stops: [{ point: A }], roundTrip: { km: 9 } })).s).toBe(403);
    await call('DELETE', '/api/admin/settings/features', undefined, admin);
    expect((await plan({ stops: [{ point: A }], roundTrip: { km: 9 } })).s).toBe(200);
    const o = (await call('GET', '/api/admin/overview', undefined, admin)).j; expect(o.engine.ok).toBe(true); expect(o.today.plan).toBeGreaterThan(3);
  });
  it('rate limits', async () => { const s = await Promise.all(Array.from({ length: 30 }, () => call('POST', '/api/parse', { text: 'x' }).then((r) => r.s))); expect(s).toContain(429); });
});
