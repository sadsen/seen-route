import { DEFAULT_PROFILES, type DrivingProfile, type Text } from '@seen/core';
import type { Env } from './env.ts';

export interface MapSource { id: string; name: Text; kind: 'vector' | 'satellite' | 'terrain'; type: 'pmtiles' | 'raster' | 'style' | 'dem'; url: string; attribution: string; license: string; enabled: boolean; offline: boolean; maxzoom: number }
export interface FeedSource { id: string; name: string; purpose: 'traffic' | 'closures' | 'weather'; type: 'geojson' | 'open-meteo'; url: string; enabled: boolean; attribution: string; license: string }
export interface RoutingSource { id: string; name: string; type: 'graphhopper'; url: string; enabled: boolean } // url '' = ENGINE_URL of the deployment
export interface ObstacleType { id: string; name: Text; temporary: boolean; ttlHours: number; hazard?: 'closure' | 'works' | 'flood'; enabled: boolean }
export interface Settings {
  maps: MapSource[];
  routing: RoutingSource[];
  feeds: FeedSource[];
  obstacles: ObstacleType[];
  profiles: DrivingProfile[];
  features: Record<'roundTrip' | 'corridor' | 'reports' | 'accounts' | 'assistantAi' | 'terrain3d', boolean>;
  coverage: { bbox: [number, number, number, number]; features: string[]; name: string }[]; // empty list = everywhere
  limits: { planPerDay: number; searchPerDay: number };
  costs: { fixedMonthlyUsd: number; perThousandPlansUsd: number };
}
const ob = (id: string, ar: string, en: string, ttlHours: number, hazard?: ObstacleType['hazard']): ObstacleType => ({ id, name: { ar, en }, temporary: ttlHours > 0, ttlHours, hazard, enabled: true });

export const DEFAULTS: Settings = {
  maps: [
    { id: 'seen', name: { ar: 'خريطة سين', en: 'SEEN map' }, kind: 'vector', type: 'pmtiles', url: '/tiles/basemap.pmtiles', attribution: '© OpenStreetMap contributors', license: 'ODbL 1.0', enabled: true, offline: true, maxzoom: 14 },
    { id: 's2', name: { ar: 'صور الأقمار الصناعية', en: 'Satellite' }, kind: 'satellite', type: 'raster', url: 'https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless_3857/default/g/{z}/{y}/{x}.jpg', attribution: 'Sentinel-2 cloudless 2016 by EOX IT Services GmbH (contains modified Copernicus Sentinel data 2016 & 2017)', license: 'CC BY 4.0 (2016 layer); confirm terms with EOX before commercial use', enabled: true, offline: false, maxzoom: 14 },
    { id: 'dem', name: { ar: 'التضاريس', en: 'Terrain' }, kind: 'terrain', type: 'dem', url: 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png', attribution: 'Terrain Tiles: Mapzen, SRTM, GMTED2010', license: 'Open data (AWS Terrain Tiles)', enabled: true, offline: false, maxzoom: 13 },
  ],
  routing: [{ id: 'primary', name: 'GraphHopper + SEEN', type: 'graphhopper', url: '', enabled: true }],
  feeds: [
    { id: 'open-meteo', name: 'Open-Meteo', purpose: 'weather', type: 'open-meteo', url: 'https://api.open-meteo.com/v1/forecast', enabled: false, attribution: 'Weather data by Open-Meteo.com', license: 'CC BY 4.0; free API is non-commercial only' },
  ],
  obstacles: [
    ob('bump', 'مطب', 'Speed bump', 0), ob('pothole', 'حفرة', 'Pothole', 24 * 60), ob('unpaved', 'طريق غير معبد', 'Unpaved road', 0), ob('water', 'تجمع مياه', 'Standing water', 36, 'flood'),
    ob('closure', 'إغلاق', 'Closure', 24 * 7, 'closure'), ob('detour', 'تحويلة', 'Detour', 24 * 14, 'works'), ob('wrong_entrance', 'مدخل خاطئ', 'Wrong entrance', 0), ob('narrow', 'طريق ضيق', 'Narrow road', 0), ob('bad_data', 'بيانات غير دقيقة', 'Inaccurate data', 0),
  ],
  profiles: DEFAULT_PROFILES,
  features: { roundTrip: true, corridor: true, reports: true, accounts: true, assistantAi: false, terrain3d: true },
  coverage: [],
  limits: { planPerDay: 20000, searchPerDay: 60000 },
  costs: { fixedMonthlyUsd: 0, perThousandPlansUsd: 0 },
};
let cache: { at: number; value: Settings } | null = null;
export async function getSettings(env: Env): Promise<Settings> {
  if (cache && Date.now() - cache.at < 15000) return cache.value;
  const rows = await env.DB.prepare('SELECT key, value FROM settings').all<{ key: string; value: string }>();
  const value = { ...DEFAULTS, ...Object.fromEntries(rows.results.filter((r) => r.key in DEFAULTS).map((r) => [r.key, JSON.parse(r.value)])) } as Settings;
  cache = { at: Date.now(), value };
  return value;
}
export const dropSettingsCache = () => (cache = null);
