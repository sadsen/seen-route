import type { DrivingProfile, EngineMeta, LngLat, ParsedCommand, Place, PlanRequest, PlanResult, PrefId, Text } from '@seen/core';
import { platform } from '../platform/index.ts';
import { TRIAL } from '../trial/flag.ts';

export interface MapSource { id: string; name: Text; kind: 'vector' | 'satellite' | 'terrain'; type: 'pmtiles' | 'raster' | 'style' | 'dem'; url: string; attribution: string; license: string; offline: boolean; maxzoom: number }
export interface AppConfig {
  maps: MapSource[]; obstacles: { id: string; name: Text; temporary: boolean }[]; profiles: DrivingProfile[]; features: Record<string, boolean>; engine: EngineMeta | null; capabilities: string[];
  live: { weather: boolean; traffic: boolean; closures: boolean }; attributions: { name: string; text: string; license: string; url?: string }[]; coverage: { bbox: [number, number, number, number]; features: string[]; name: string }[];
}
export interface Street { name: string; ref: string; wayId: number; wayIds: number[]; distanceM: number; snapped: LngLat; segment: LngLat[]; lines: LngLat[][]; properties: Record<string, string> }
export interface Junction { lat: number; lon: number; wayIds: number[]; names: string[]; distanceM: number }
export interface Report { id: string; type: string; lat: number; lon: number; wayId: number | null; street: string; note: string; status: 'pending' | 'confirmed'; confirmations: number; createdAt: number; expiresAt: number | null }
export class ApiError extends Error { code: string; status: number; constructor(status: number, code: string, m: string) { super(m); this.status = status; this.code = code; } }

let bearer: string | null = null;
export const setBearer = (t: string | null) => { bearer = t; };
const flying = new Map<string, Promise<unknown>>();
export async function api<T>(method: string, path: string, body?: unknown, signal?: AbortSignal): Promise<T> {
  const key = method === 'GET' ? path : '';
  if (key && flying.has(key)) return flying.get(key) as Promise<T>; // identical simultaneous reads share one request
  const p = (async () => {
    if (TRIAL) { const x = await (await import('../trial/none.ts')).localApi(method, path, body); signal?.throwIfAborted(); if (!x.ok) throw new ApiError(x.status ?? 500, x.code ?? 'internal', x.message ?? ''); return x.value as T; }
    let r: Response;
    try {
      r = await fetch(platform.apiBase + path, { method, signal, credentials: platform.apiBase ? 'omit' : 'same-origin', headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...(bearer ? { authorization: `Bearer ${bearer}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
    } catch (e) { if ((e as Error).name === 'AbortError') throw e; throw new ApiError(0, 'offline', 'offline'); }
    const j = (await r.json().catch(() => null)) as { error?: { code: string; message: string } } | null;
    if (!r.ok) throw new ApiError(r.status, j?.error?.code ?? 'http', j?.error?.message ?? `HTTP ${r.status}`);
    return j as T;
  })();
  if (key) { flying.set(key, p); void p.finally(() => flying.delete(key)).catch(() => {}); }
  return p;
}
const at = (p: LngLat) => `lat=${p[1].toFixed(6)}&lon=${p[0].toFixed(6)}`;
export const getConfig = () => api<AppConfig>('GET', '/api/config');
export const plan = (r: PlanRequest, s?: AbortSignal) => api<PlanResult>('POST', '/api/plan', r, s);
export const planBack = (request: PlanRequest, outbound: LngLat[]) => api<{ result: PlanResult; sameRoadShare: number }>('POST', '/api/return', { request, outbound });
export const optimize = (r: PlanRequest) => api<{ order: number[]; beforeMs: number; afterMs: number }>('POST', '/api/optimize', r);
export const search = (q: string, near: LngLat | null, s?: AbortSignal) => api<Place[]>('GET', `/api/search?q=${encodeURIComponent(q)}${near ? `&lat=${near[1].toFixed(2)}&lon=${near[0].toFixed(2)}` : ''}`, undefined, s);
export const placesNear = (kinds: string[], p: LngLat, radius: number) => api<Place[]>('GET', `/api/places?kinds=${kinds.join(',')}&${at(p)}&radius=${radius}`);
export const corridor = (points: LngLat[], kinds: string[], radiusM: number) => api<Place[]>('POST', '/api/corridor', { points, kinds, radiusM });
export const street = (p: LngLat) => api<Street>('GET', `/api/street?${at(p)}`);
export const junction = (p: LngLat) => api<Junction>('GET', `/api/junction?${at(p)}`);
export const expand = (url: string) => api<{ url: string }>('GET', `/api/expand?url=${encodeURIComponent(url)}`);
export const parseRemote = (text: string, lang: string) => api<ParsedCommand>('POST', '/api/parse', { text, lang });
export const reportsIn = (b: [number, number, number, number]) => api<Report[]>('GET', `/api/reports?w=${b[0].toFixed(3)}&s=${b[1].toFixed(3)}&e=${b[2].toFixed(3)}&n=${b[3].toFixed(3)}`);
export const sendReport = (type: string, point: LngLat, note: string) => api<{ id: string; duplicate: boolean }>('POST', '/api/reports', { type, point, note });
export type { PrefId };

/** Service roads beside highways as [state, flat lon/lat list], from scripts/data/frontage.py. */
export async function serviceRoadLines(): Promise<['open' | 'closed', number[]][]> {
  const r = await fetch(TRIAL ? new URL('data/service-roads.json', document.baseURI) : `${platform.apiBase}/tiles/service-roads.json`); if (!r.ok) throw new Error(String(r.status)); return r.json();
}
