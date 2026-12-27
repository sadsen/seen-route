import { EngineError, optimizeStops, planRequest, planReturn, planRoute, point, ValidationError, DEFAULT_PROFILES, type GraphHopperEngine, type LngLat, type PlanRequest } from '@seen/core';
import { localEngine } from '@seen/core/local';

/** The same planning code as apps/worker, on the on-device engine. Nothing leaves the browser. */
let engine: GraphHopperEngine | null = null;
const fail = (status: number, code: string) => Object.assign(new Error(code), { status, code });
async function handle(method: string, path: string, body: Record<string, unknown>): Promise<unknown> {
  const e = engine!, u = new URL(path, 'http://local'), q = u.searchParams, at = (): LngLat => [Number(q.get('lon')), Number(q.get('lat'))];
  const req = (raw: unknown): PlanRequest => ({ ...planRequest(raw), hazards: [], live: { traffic: false, closures: false, weather: false } as never });
  switch (`${method} ${u.pathname}`) {
    case 'GET /api/config': return {
      maps: [{ id: 'seen', name: { ar: 'خريطة سين', en: 'SEEN map' }, kind: 'vector', type: 'pmtiles', url: 'trial', attribution: '© OpenStreetMap contributors', license: 'ODbL 1.0', offline: false, maxzoom: 14 },
        { id: 's2', name: { ar: 'صور الأقمار الصناعية', en: 'Satellite' }, kind: 'satellite', type: 'raster', url: 'https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless-2025_3857/default/g/{z}/{y}/{x}.jpg', attribution: '<a href="https://cloudless.eox.at" target="_blank" rel="noreferrer">EOxCloudless</a> by EOX IT Services GmbH (Contains modified Copernicus Sentinel data 2025)', license: 'CC BY-NC-SA 4.0 (non-commercial)', offline: false, maxzoom: 14 },
        { id: 'dem', name: { ar: 'التضاريس', en: 'Terrain' }, kind: 'terrain', type: 'dem', url: 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png', attribution: 'Terrain Tiles: Mapzen, SRTM, GMTED2010', license: 'Open data (AWS Terrain Tiles)', offline: false, maxzoom: 13 }],
      obstacles: [], profiles: DEFAULT_PROFILES, features: { roundTrip: true, corridor: true, reports: false, accounts: false, assistantAi: false, terrain3d: false }, coverage: [], engine: await e.meta(), capabilities: [...(await e.capabilities())],
      live: { weather: false, traffic: false, closures: false }, attributions: [{ name: 'OpenStreetMap', text: '© OpenStreetMap contributors', license: 'ODbL 1.0', url: 'https://www.openstreetmap.org/copyright' }, { name: 'EOxCloudless 2025', text: 'Contains modified Copernicus Sentinel data 2025', license: 'CC BY-NC-SA 4.0', url: 'https://cloudless.eox.at' }, { name: 'AWS Terrain Tiles', text: 'Mapzen, SRTM, GMTED2010', license: 'Open data', url: 'https://registry.opendata.aws/terrain-tiles/' }],
    };
    case 'POST /api/plan': return planRoute(e, req(body));
    case 'POST /api/return': return planReturn(e, req(body.request), (body.outbound as LngLat[]).map((p) => point(p, 'outbound')));
    case 'POST /api/optimize': return optimizeStops(e, req(body));
    case 'GET /api/search': { const t = (q.get('q') ?? '').trim(); return t.length < 2 ? [] : e.search(t, q.get('lat') ? at() : null, 'ar', 15); }
    case 'GET /api/places': return e.near((q.get('kinds') ?? '').split(','), at(), Number(q.get('radius')));
    case 'GET /api/street': return e.street(at());
    case 'GET /api/junction': return e.junction(at());
    case 'POST /api/corridor': return e.corridor(body.points as LngLat[], body.kinds as string[], body.radiusM as number);
    case 'GET /api/reports': return [];
    default: throw fail(501, 'no_source');
  }
}
let chain: Promise<unknown> = Promise.resolve();
onmessage = (m: MessageEvent) => {
  const d = m.data as { id: number; init?: { roads: ArrayBuffer; places: string; nodes: string }; method: string; path: string; body: Record<string, unknown> };
  chain = chain.then(async () => {
    try { if (d.init) { engine = localEngine(d.init.roads, d.init.places, d.init.nodes); postMessage({ id: d.id, ok: true }); } else postMessage({ id: d.id, ok: true, value: await handle(d.method, d.path, d.body) }); }
    catch (x) {
      const e = x as Error & { status?: number; code?: string };
      postMessage({ id: d.id, ok: false, status: e.status ?? (x instanceof ValidationError || x instanceof EngineError ? 422 : 500), code: x instanceof ValidationError ? 'invalid_input' : e.code?.toLowerCase() ?? 'internal', message: e.message });
    }
  });
};
