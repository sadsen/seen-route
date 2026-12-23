import type { LngLat, Stop } from './types.ts';

const ok = (lat: number, lon: number): LngLat | null => (Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180 ? [lon, lat] : null);
const NUM = '(-?\\d{1,3}(?:\\.\\d+)?)';
const latin = (s: string) => s.replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x660)).replace(/٫/g, '.').replace(/،/g, ',');

export function parseCoordinates(text: string): LngLat | null {
  const s = latin(text).trim();
  const m = new RegExp(`^${NUM}\\s*[, ]\\s*${NUM}$`).exec(s);
  if (m) return ok(Number(m[1]), Number(m[2]));
  const dms = /^(\d+)°\s*(\d+)['′]\s*([\d.]+)?["″]?\s*([NS])[, ]+(\d+)°\s*(\d+)['′]\s*([\d.]+)?["″]?\s*([EW])$/i.exec(s);
  if (!dms) return null;
  const v = (d: number, sign: string) => (Number(dms[d]) + Number(dms[d + 1]) / 60 + Number(dms[d + 2] ?? 0) / 3600) * (/[SW]/i.test(sign) ? -1 : 1);
  return ok(v(1, dms[4]!), v(5, dms[8]!));
}

export type ParsedLink = { kind: 'point'; point: LngLat; name?: string } | { kind: 'short'; url: string } | { kind: 'query'; q: string } | { kind: 'route'; stops: Stop[] };
export const SHORT_HOSTS = ['maps.app.goo.gl', 'goo.gl', 'g.co', 'maps.apple', 'waze.com'];

/** Understands coordinates and links shared from Google Maps, Apple Maps, Waze, OpenStreetMap, geo: URIs and SEEN Route itself. */
export function parseLink(input: string): ParsedLink | null {
  const coords = parseCoordinates(input);
  if (coords) return { kind: 'point', point: coords };
  const raw = /(https?:\/\/\S+|geo:\S+|seenroute:\S+)/i.exec(input)?.[1];
  if (!raw) return null;
  if (/^geo:/i.test(raw)) {
    const m = new RegExp(`^geo:${NUM},${NUM}(?:.*[?&]q=([^&]+))?`, 'i').exec(raw);
    if (!m) return null;
    const q = m[3] ? decodeURIComponent(m[3].replace(/\+/g, ' ')) : '', inner = new RegExp(`^${NUM},${NUM}(?:\\((.+)\\))?`).exec(q);
    const p = inner ? ok(Number(inner[1]), Number(inner[2])) : ok(Number(m[1]), Number(m[2]));
    if (p && !(p[0] === 0 && p[1] === 0)) return { kind: 'point', point: p, name: inner?.[3] };
    return q ? { kind: 'query', q } : null;
  }
  let u: URL;
  try { u = new URL(raw); } catch { return null; }
  const own = decodeShare(u.hash);
  if (own) return own;
  const host = u.hostname.replace(/^www\./, '');
  const pair = (s: string | null) => (s ? parseCoordinates(s.replace(/^loc:/, '').replace('+', ' ')) : null);
  const name = u.searchParams.get('q') && !pair(u.searchParams.get('q')) ? u.searchParams.get('q')! : undefined;
  const pin = /!3d(-?[\d.]+)!4d(-?[\d.]+)/.exec(u.href);
  if (pin) { const p = ok(Number(pin[1]), Number(pin[2])); if (p) return { kind: 'point', point: p, name: placeName(u) }; }
  for (const k of ['destination', 'daddr', 'll', 'sll', 'coordinate', 'q', 'query', 'center', 'to']) { const p = pair(u.searchParams.get(k)?.replace(/^ll\./, '') ?? null); if (p) return { kind: 'point', point: p, name }; }
  const la = u.searchParams.get('mlat'), lo = u.searchParams.get('mlon');
  if (la && lo) { const p = ok(Number(la), Number(lo)); if (p) return { kind: 'point', point: p }; }
  const at = new RegExp(`@${NUM},${NUM}`).exec(u.pathname) ?? new RegExp(`^#map=\\d+(?:\\.\\d+)?/${NUM}/${NUM}`).exec(u.hash) ?? new RegExp(`/(?:search|place|dir/[^/]*)/${NUM},\\+?${NUM}`).exec(u.pathname);
  if (at) { const p = ok(Number(at[1]), Number(at[2])); if (p) return { kind: 'point', point: p, name: placeName(u) }; }
  if (SHORT_HOSTS.some((h) => host === h || host.endsWith(`.${h}`))) return { kind: 'short', url: u.href };
  const q = placeName(u) ?? u.searchParams.get('q') ?? u.searchParams.get('query') ?? u.searchParams.get('daddr');
  return q ? { kind: 'query', q } : null;
}
function placeName(u: URL): string | undefined {
  const m = /\/(?:place|search)\/([^/@]+)/.exec(u.pathname);
  const s = m ? decodeURIComponent(m[1]!.replace(/\+/g, ' ')) : undefined;
  return s && !parseCoordinates(s) ? s : undefined;
}

const b64 = (s: string) => btoa(String.fromCharCode(...new TextEncoder().encode(s))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64 = (s: string) => new TextDecoder().decode(Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0)));
const r5 = (n: number) => Math.round(n * 1e6) / 1e6;
/** Shares live in the URL fragment, which browsers never send to a server. */
export const sharePlace = (origin: string, p: LngLat, name = '', note = '') => `${origin}/#p=${b64(JSON.stringify([r5(p[0]), r5(p[1]), name.slice(0, 120), note.slice(0, 300)]))}`;
export const shareRoute = (origin: string, stops: Stop[]) => `${origin}/#r=${b64(JSON.stringify(stops.map((s) => [r5(s.point[0]), r5(s.point[1]), s.name ?? '', s.via ? 1 : 0, s.side ?? 'any'])))}`;
export function decodeShare(hash: string): ParsedLink | null {
  const m = /^#([pr])=([\w-]+)$/.exec(hash);
  if (!m) return null;
  try {
    const j = JSON.parse(unb64(m[2]!));
    if (m[1] === 'p') { const p = ok(Number(j[1]), Number(j[0])); return p ? { kind: 'point', point: p, name: String(j[2] ?? '').slice(0, 120) || undefined } : null; }
    const stops = (j as unknown[][]).slice(0, 25).map((s): Stop | null => { const p = ok(Number(s[1]), Number(s[0])); return p && { point: p, name: String(s[2] ?? '').slice(0, 120), via: s[3] === 1, side: s[4] === 'right' || s[4] === 'left' ? s[4] : 'any' }; });
    return stops.length > 1 && stops.every((s) => s) ? { kind: 'route', stops: stops as Stop[] } : null;
  } catch { return null; }
}
export function toGpx(name: string, points: LngLat[]): string {
  const esc = (s: string) => s.replace(/[<>&"]/g, (c) => `&#${c.charCodeAt(0)};`);
  return `<?xml version="1.0" encoding="UTF-8"?>\n<gpx version="1.1" creator="SEEN Route" xmlns="http://www.topografix.com/GPX/1/1"><metadata><copyright author="OpenStreetMap contributors"><license>https://opendatacommons.org/licenses/odbl/</license></copyright></metadata><trk><name>${esc(name)}</name><trkseg>${points.map((p) => `<trkpt lat="${p[1]}" lon="${p[0]}"/>`).join('')}</trkseg></trk></gpx>`;
}
