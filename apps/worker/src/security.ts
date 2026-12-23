import type { Context, MiddlewareHandler } from 'hono';
import { getCookie, setCookie } from 'hono/cookie';
import { HttpError, type AppEnv, type Env, type User } from './env.ts';

const enc = new TextEncoder();
const hex = (b: ArrayBuffer | Uint8Array) => [...new Uint8Array(b as ArrayBuffer)].map((x) => x.toString(16).padStart(2, '0')).join('');
export const sha256 = async (s: string) => hex(await crypto.subtle.digest('SHA-256', enc.encode(s)));
export const randomId = (bytes = 16) => hex(crypto.getRandomValues(new Uint8Array(bytes)));
export async function hashPassword(password: string, salt: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
  // 100 000 iterations is the maximum Workers accepts for PBKDF2
  return hex(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: enc.encode(salt), iterations: 100000 }, key, 256));
}
export function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}
const COOKIE = 'seen_session', TTL = 60 * 86400;
export async function startSession(c: Context<AppEnv>, userId: string): Promise<string> {
  const token = randomId(32), now = Date.now();
  await c.env.DB.batch([
    c.env.DB.prepare('INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?,?,?,?)').bind(await sha256(token), userId, now, now + TTL * 1000),
    c.env.DB.prepare('DELETE FROM sessions WHERE expires_at < ?').bind(now),
  ]);
  setCookie(c, COOKIE, token, { httpOnly: true, secure: new URL(c.req.url).protocol === 'https:', sameSite: 'Strict', path: '/', maxAge: TTL });
  return token;
}
export const sessionToken = (c: Context<AppEnv>) => /^Bearer ([0-9a-f]{64})$/.exec(c.req.header('authorization') ?? '')?.[1] ?? getCookie(c, COOKIE) ?? null;
/** Loads the session, if any. Accounts are optional, so anonymous requests pass. */
export const loadUser: MiddlewareHandler<AppEnv> = async (c, next) => {
  c.set('user', null);
  const t = sessionToken(c);
  if (t) {
    const u = await c.env.DB.prepare('SELECT u.id, u.email, u.name, u.role FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ? AND s.expires_at > ? AND u.disabled = 0').bind(await sha256(t), Date.now()).first<User>();
    c.set('user', u ?? null);
  }
  await next();
};
export const NATIVE_ORIGINS = ['capacitor://localhost', 'https://localhost', 'http://localhost'];
/** Cookie-authenticated writes must come from our own pages. Native shells use bearer tokens and fixed origins. */
export const sameOrigin: MiddlewareHandler<AppEnv> = async (c, next) => {
  if (!['GET', 'HEAD', 'OPTIONS'].includes(c.req.method)) {
    const o = c.req.header('origin');
    if (o && o !== new URL(c.req.url).origin && o !== c.env.PUBLIC_ORIGIN && !(NATIVE_ORIGINS.includes(o) && !getCookie(c, COOKIE))) throw new HttpError(403, 'bad_origin');
  }
  await next();
};
export const need = (...roles: User['role'][]): MiddlewareHandler<AppEnv> => async (c, next) => {
  const u = c.get('user');
  if (!u) throw new HttpError(401, 'login_required');
  if (roles.length && !roles.includes(u.role)) throw new HttpError(403, 'forbidden');
  await next();
};
const ip = (c: Context<AppEnv>) => c.req.header('cf-connecting-ip') ?? 'local';
/** Pseudonymous client key: the address itself is never stored. The daily salt makes keys unlinkable across days. */
export const clientKey = async (c: Context<AppEnv>, scope: string) => `${scope}:${(await sha256(`${new Date().toISOString().slice(0, 10)}|${ip(c)}`)).slice(0, 24)}`;

const windows = new Map<string, { n: number; reset: number }>();
export const limit = (scope: string, max: number): MiddlewareHandler<AppEnv> => async (c, next) => {
  const key = await clientKey(c, scope), now = Date.now();
  if (c.env.LIMITER && !(await c.env.LIMITER.limit({ key })).success) throw new HttpError(429, 'rate_limited');
  const w = windows.get(key);
  if (!w || w.reset < now) { if (windows.size > 5000) windows.clear(); windows.set(key, { n: 1, reset: now + 60000 }); }
  else if (++w.n > max) throw new HttpError(429, 'rate_limited');
  await next();
};
/** Durable counter for sensitive actions such as sign-in attempts. */
export async function throttle(env: Env, key: string, max: number, seconds: number) {
  const now = Date.now();
  const r = await env.DB.prepare('INSERT INTO throttle (key, n, reset_at) VALUES (?1, 1, ?2) ON CONFLICT(key) DO UPDATE SET n = CASE WHEN reset_at < ?3 THEN 1 ELSE n + 1 END, reset_at = CASE WHEN reset_at < ?3 THEN ?2 ELSE reset_at END RETURNING n').bind(key, now + seconds * 1000, now).first<{ n: number }>();
  if ((r?.n ?? 0) > max) throw new HttpError(429, 'rate_limited');
}
/** Feeds may only be public https hosts. */
export function publicHttps(url: string): URL {
  let u: URL;
  try { u = new URL(url); } catch { throw new HttpError(422, 'bad_url'); }
  if (u.protocol !== 'https:' || u.username || !u.hostname.includes('.') || /^[\d.]+$|:|\.(local|internal|localhost)$/.test(u.hostname)) throw new HttpError(422, 'bad_url', 'only public https hosts are allowed');
  return u;
}
