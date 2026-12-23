import { describe, expect, it } from 'vitest';
import { geojsonFeed, isSevere, OpenMeteo } from '../../../apps/worker/src/live.ts';
import { publicHttps } from '../../../apps/worker/src/security.ts';

const reply = (x: unknown) => (async () => new Response(JSON.stringify(x))) as unknown as typeof fetch;
const poly = { type: 'Polygon', coordinates: [[[46, 24], [46.1, 24], [46.1, 24.1], [46, 24]]] };
describe('live source adapters (contract tests with recorded shapes, no live service)', () => {
  it('geojson feed: maps kinds, drops expired and unknown', async () => {
    const f = { id: 'f', name: 'F', purpose: 'traffic' as const, type: 'geojson' as const, url: 'https://x.example/a', enabled: true, attribution: '', license: '' };
    const h = await geojsonFeed(f, reply({ features: [{ id: 1, geometry: poly, properties: { kind: 'congestion', speedFactor: 0.4 } }, { geometry: { type: 'Point', coordinates: [46, 24] }, properties: { kind: 'closure', radiusM: 50 } }, { geometry: poly, properties: { kind: 'works', until: '2020-01-01' } }, { geometry: poly, properties: { kind: 'alien' } }] }));
    expect(h.map((x) => x.kind)).toEqual(['congestion', 'closure']); expect(h[0]!.speedFactor).toBe(0.4);
  });
  it('open-meteo: picks the right hour and rounds coordinates', async () => {
    let url = '';
    const w = new OpenMeteo('https://api.open-meteo.com/v1/forecast', (async (u: string) => { url = u; return new Response(JSON.stringify({ hourly: { time: ['2026-01-01T00:00', '2026-01-01T01:00'], precipitation: [0, 5], temperature_2m: [10, 11], wind_speed_10m: [1, 2], wind_gusts_10m: [3, 4], visibility: [9000, 800], weather_code: [0, 61] } })); }) as unknown as typeof fetch);
    const [s] = await w.sample([{ at: [46.67531, 24.71362], time: '2026-01-01T01:20:00Z' }]);
    expect(s).toMatchObject({ precipMm: 5, visibilityM: 800 }); expect(isSevere(s!)).toBe(true); expect(url).toContain('latitude=24.71&');
  });
  it('feeds must be public https', () => { for (const u of ['http://a.com', 'https://127.0.0.1', 'https://x.local', 'https://u:p@a.com', 'https://localhost']) expect(() => publicHttps(u)).toThrow(); expect(publicHttps('https://a.example/x').hostname).toBe('a.example'); });
});
