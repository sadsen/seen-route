export interface Env {
  DB: D1Database;
  ASSETS: Fetcher;
  TILES?: R2Bucket;
  LIMITER?: { limit(o: { key: string }): Promise<{ success: boolean }> };
  ENGINE_URL: string;
  ENGINE_TOKEN?: string;
  TILES_ORIGIN?: string;
  PUBLIC_ORIGIN?: string;
  ADMIN_SETUP_TOKEN?: string;
  AI_PARSER_URL?: string;
  AI_PARSER_KEY?: string;
}
export interface User { id: string; email: string; name: string; role: 'user' | 'reviewer' | 'admin' }
export type AppEnv = { Bindings: Env; Variables: { user: User | null; rid: string } };
export class HttpError extends Error {
  status: 400 | 401 | 403 | 404 | 409 | 413 | 422 | 429 | 501 | 502;
  code: string;
  constructor(status: HttpError['status'], code: string, message = code) { super(message); this.status = status; this.code = code; }
}
