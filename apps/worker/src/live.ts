import { circle, meters, type Hazard, type LngLat, type WeatherProvider, type WeatherSample } from '@seen/core';
import type { Env } from './env.ts';
import type { FeedSource, Settings } from './settings.ts';

type Box = [number, number, number, number];
const feedCache = new Map<string, { at: number; value: Hazard[] }>();
const KINDS = ['closure', 'works', 'flood', 'congestion', 'weather'];

/**
 * Generic live feed: GeoJSON FeatureCollection of Polygons or Points with properties
 * { kind: closure|works|flood|congestion|weather, speedFactor?, radiusM?, from?, until?, updatedAt? }.
 */
export async function geojsonFeed(f: FeedSource, get: typeof fetch = fetch): Promise<Hazard[]> {
  const hit = feedCache.get(f.url);
  if (hit && Date.now() - hit.at < 60000) return hit.value;
  const res = await get(f.url, { signal: AbortSignal.timeout(6000), headers: { accept: 'application/geo+json, application/json' } });
  if (!res.ok) throw new Error(`feed ${f.id}: HTTP ${res.status}`);
  const j = (await res.json()) as { features?: { id?: string | number; geometry?: { type: string; coordinates: unknown }; properties?: Record<string, unknown> }[] };
  const now = Date.now(), out: Hazard[] = [];
  for (const [i, x] of (j.features ?? []).slice(0, 5000).entries()) {
    const p = x.properties ?? {};
    if (!KINDS.includes(String(p.kind)) || (p.from && Date.parse(String(p.from)) > now) || (p.until && Date.parse(String(p.until)) < now)) continue;
    const ring = x.geometry?.type === 'Polygon' ? (x.geometry.coordinates as LngLat[][])[0] : x.geometry?.type === 'Point' ? circle(x.geometry.coordinates as LngLat, Math.min(20000, Math.max(15, Number(p.radiusM) || 40))) : null;
    if (!ring || ring.length < 4 || ring.length > 400) continue;
    out.push({ id: `${f.id}:${x.id ?? i}`, kind: p.kind as Hazard['kind'], polygon: ring, source: f.name, updatedAt: p.updatedAt ? String(p.updatedAt) : undefined, speedFactor: typeof p.speedFactor === 'number' ? p.speedFactor : undefined });
  }
  feedCache.set(f.url, { at: Date.now(), value: out });
  return out;
}

export class OpenMeteo implements WeatherProvider {
  readonly id = 'open-meteo';
  readonly attribution = 'Weather data by Open-Meteo.com (CC BY 4.0)';
  private url: string;
  private get: typeof fetch;
  constructor(url: string, get: typeof fetch = (a, b) => fetch(a, b)) { this.url = url; this.get = get; }
  async sample(points: { at: LngLat; time: string }[]): Promise<WeatherSample[]> {
    const u = new URL(this.url), pts = points.slice(0, 20);
    u.searchParams.set('latitude', pts.map((p) => p.at[1].toFixed(2)).join(',')); // ~1 km rounding: enough for weather, kinder to privacy
    u.searchParams.set('longitude', pts.map((p) => p.at[0].toFixed(2)).join(','));
    u.searchParams.set('hourly', 'temperature_2m,precipitation,wind_speed_10m,wind_gusts_10m,visibility,weather_code');
    u.searchParams.set('forecast_days', '3'); u.searchParams.set('timezone', 'UTC');
    const r = await this.get(u.href, { signal: AbortSignal.timeout(6000) });
    if (!r.ok) throw new Error(`open-meteo: HTTP ${r.status}`);
    const j = await r.json(), list = (Array.isArray(j) ? j : [j]) as { hourly: Record<string, (number | null)[]> & { time: string[] } }[];
    return pts.map((p, i) => {
      const h = list[i]?.hourly, k = h ? h.time.findIndex((t) => Date.parse(`${t}Z`) > Date.parse(p.time) - 3600000) : -1, v = (n: string) => (k < 0 ? null : (h![n]?.[k] ?? null));
      return { at: p.at, time: p.time, tempC: v('temperature_2m'), precipMm: v('precipitation'), windKmh: v('wind_speed_10m'), gustKmh: v('wind_gusts_10m'), visibilityM: v('visibility'), code: v('weather_code') };
    });
  }
}
export const isSevere = (s: WeatherSample) => (s.precipMm ?? 0) >= 2.5 || (s.gustKmh ?? 0) >= 65 || (s.visibilityM ?? 1e9) < 1000;

/** Everything live that may influence a route: confirmed reports, enabled feeds, severe weather. Failures degrade to "unavailable", never to "clear". */
export async function collectHazards(env: Env, s: Settings, stops: LngLat[], at: Date, wantWeather: boolean): Promise<{ hazards: Hazard[]; live: { weather: boolean; traffic: boolean }; failed: string[] }> {
  const lon = stops.map((p) => p[0]), lat = stops.map((p) => p[1]), pad = 0.15 + 0.3 * Math.max(Math.max(...lon) - Math.min(...lon), Math.max(...lat) - Math.min(...lat));
  const box: Box = [Math.min(...lon) - pad, Math.min(...lat) - pad, Math.max(...lon) + pad, Math.max(...lat) + pad];
  const hazards: Hazard[] = [], failed: string[] = [], live = { weather: false, traffic: false };
  const kinds = new Map(s.obstacles.filter((o) => o.hazard && o.enabled).map((o) => [o.id, o.hazard!]));
  if (kinds.size) {
    const rows = await env.DB.prepare(`SELECT id, type, lat, lon, way_id, updated_at FROM reports WHERE status = 'confirmed' AND (expires_at IS NULL OR expires_at > ?) AND lat BETWEEN ? AND ? AND lon BETWEEN ? AND ? AND type IN (${[...kinds].map(() => '?').join(',')}) LIMIT 200`)
      .bind(at.getTime(), box[1], box[3], box[0], box[2], ...kinds.keys()).all<{ id: string; type: string; lat: number; lon: number; way_id: number | null; updated_at: number }>();
    for (const r of rows.results) hazards.push({ id: r.id, kind: kinds.get(r.type)!, polygon: circle([r.lon, r.lat], 35, 16), wayIds: r.way_id ? [r.way_id] : undefined, source: 'reports', updatedAt: new Date(r.updated_at).toISOString() });
  }
  await Promise.all(s.feeds.filter((f) => f.enabled).map(async (f) => {
    try {
      if (f.type === 'geojson') {
        const all = await geojsonFeed(f);
        hazards.push(...all.filter((h) => h.polygon.some((p) => p[0] >= box[0] && p[0] <= box[2] && p[1] >= box[1] && p[1] <= box[3])).slice(0, 150));
        if (f.purpose === 'traffic') live.traffic = true;
        if (f.purpose === 'weather') live.weather = true;
      } else if (wantWeather) {
        const pts: LngLat[] = [];
        stops.forEach((p, i) => { const q = stops[i + 1]; if (!q) return void pts.push(p); const n = Math.min(6, Math.ceil(meters(p, q) / 40000)); for (let k = 0; k < n; k++) pts.push([p[0] + ((q[0] - p[0]) * k) / n, p[1] + ((q[1] - p[1]) * k) / n]); });
        const samples = await new OpenMeteo(f.url).sample(pts.slice(0, 20).map((p) => ({ at: p, time: at.toISOString() })));
        live.weather = true;
        samples.forEach((w, i) => { if (isSevere(w)) hazards.push({ id: `wx${i}`, kind: 'weather', polygon: circle(w.at, 12000, 24), source: f.name }); });
      }
    } catch { failed.push(f.id); }
  }));
  return { hazards, live, failed };
}
