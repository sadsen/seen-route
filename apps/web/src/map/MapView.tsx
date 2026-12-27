import { useEffect, useRef } from 'react';
import { AttributionControl, GeoJSONSource, Map as GLMap, Marker, ScaleControl, setWorkerUrl, type MapMouseEvent, type MapTouchEvent } from 'maplibre-gl';
import { TRIAL } from '../trial/flag.ts';
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';
import 'maplibre-gl/dist/maplibre-gl.css';
import { bboxOf, circle, cumulative, meters, pointAt, project, type LngLat, type Route } from '@seen/core';
import { reportsIn, serviceRoadLines } from '../data/api.ts';
import { dragRoute, fillSlot, pickRoute, setStops } from '../data/actions.ts';
import { activeRoute, get, persistSession, set, setSettings, toast, tx, useStore } from '../data/store.ts';
import { dist, dur } from '../ui/kit.tsx';
import { buildStyle } from './style.ts';
import { registerTiles, setArchive } from './tiles.ts';

if (!TRIAL) setWorkerUrl(workerUrl);
registerTiles();
export let map: GLMap | null = null;
type FC = GeoJSON.FeatureCollection;
const line = (coordinates: LngLat[], properties = {}): GeoJSON.Feature => ({ type: 'Feature', properties, geometry: { type: 'LineString', coordinates } });
const poly = (r: LngLat[], properties = {}): GeoJSON.Feature => ({ type: 'Feature', properties, geometry: { type: 'Polygon', coordinates: [[...r, r[0]!]] } });
const pt = (coordinates: LngLat, properties = {}): GeoJSON.Feature => ({ type: 'Feature', properties, geometry: { type: 'Point', coordinates } });
const fc = (features: GeoJSON.Feature[]): FC => ({ type: 'FeatureCollection', features });
const EMPTY = fc([]);
export const COLORS = { brand: '#0c7c78', route: '#1a73e8', routeCase: '#0b3d91', alt: '#6d7f96', altCase: '#3d4b5f', done: '#9aa5b1', hot: '#d9482b', like: '#2f8f4e' };

export const SERVICE = { open: '#1f9d55', closed: '#d9482b' };
let service: FC = EMPTY;
/** The service roads of the whole data area, fetched the first time the layer is shown. */
async function showService(on: boolean) {
  if (on && !service.features.length) try { service = fc((await serviceRoadLines()).map(([state, c]) => line(Array.from({ length: c.length / 2 }, (_, i) => [c[2 * i]!, c[2 * i + 1]!] as LngLat), { color: SERVICE[state] }))); } catch { setSettings({ showService: false }); toast(tx('تعذر تحميل طبقة طرق الخدمة.', 'The service road layer could not be loaded.'), 'bad'); return; }
  if (get().settings.showService === on) data('service', on ? service : EMPTY);
}
function overlays(m: GLMap) {
  const src = (id: string) => { if (!m.getSource(id)) m.addSource(id, { type: 'geojson', data: EMPTY }); };
  ['areas', 'service', 'explored', 'alts', 'done', 'route', 'feat', 'pts', 'draw', 'me', 'drag'].forEach(src);
  const add = (l: Parameters<GLMap['addLayer']>[0]) => { if (!m.getLayer(l.id)) m.addLayer(l, m.getLayer('t-road') && l.type !== 'symbol' ? 't-road' : undefined); };
  const round = { 'line-cap': 'round', 'line-join': 'round' } as const, w = (a: number, b: number) => ['interpolate', ['linear'], ['zoom'], 9, a, 17, b] as never;
  add({ id: 'areas', type: 'fill', source: 'areas', paint: { 'fill-color': COLORS.hot, 'fill-opacity': 0.16 } });
  add({ id: 'areas-l', type: 'line', source: 'areas', paint: { 'line-color': COLORS.hot, 'line-width': 1.6, 'line-dasharray': [3, 2] } });
  add({ id: 'service', type: 'line', source: 'service', minzoom: 9, layout: round, paint: { 'line-color': ['get', 'color'], 'line-width': w(1.6, 11), 'line-opacity': 0.85 } });
  add({ id: 'explored', type: 'line', source: 'explored', layout: round, paint: { 'line-color': '#7a5cc0', 'line-width': w(2, 8), 'line-opacity': 0.45 } });
  add({ id: 'alts-case', type: 'line', source: 'alts', layout: round, paint: { 'line-color': COLORS.altCase, 'line-width': w(5, 14), 'line-opacity': 0.7 } });
  add({ id: 'alts', type: 'line', source: 'alts', layout: round, paint: { 'line-color': COLORS.alt, 'line-width': w(3.5, 10) } });
  add({ id: 'alts-hit', type: 'line', source: 'alts', layout: round, paint: { 'line-color': '#000', 'line-opacity': 0.001, 'line-width': 26 } });
  add({ id: 'done', type: 'line', source: 'done', layout: round, paint: { 'line-color': COLORS.done, 'line-width': w(4, 12), 'line-opacity': 0.8 } });
  add({ id: 'route-case', type: 'line', source: 'route', layout: round, paint: { 'line-color': COLORS.routeCase, 'line-width': w(6, 17) } });
  add({ id: 'route', type: 'line', source: 'route', layout: round, paint: { 'line-color': ['get', 'color'], 'line-width': w(4, 12) } });
  add({ id: 'route-hit', type: 'line', source: 'route', layout: round, paint: { 'line-color': '#000', 'line-opacity': 0.001, 'line-width': 34 } });
  add({ id: 'feat-l', type: 'line', source: 'feat', filter: ['==', ['geometry-type'], 'LineString'], layout: round, paint: { 'line-color': ['coalesce', ['get', 'color'], '#f2b632'], 'line-width': w(5, 14) } });
  add({ id: 'feat', type: 'circle', source: 'feat', filter: ['==', ['geometry-type'], 'Point'], paint: { 'circle-color': '#f2b632', 'circle-radius': 7, 'circle-stroke-color': '#3a2a00', 'circle-stroke-width': 2 } });
  add({ id: 'pts', type: 'circle', source: 'pts', paint: { 'circle-color': ['get', 'color'], 'circle-radius': ['get', 'r'], 'circle-stroke-color': '#fff', 'circle-stroke-width': 1.5 } });
  add({ id: 'draw', type: 'fill', source: 'draw', filter: ['==', ['geometry-type'], 'Polygon'], paint: { 'fill-color': COLORS.hot, 'fill-opacity': 0.25 } });
  add({ id: 'draw-l', type: 'line', source: 'draw', paint: { 'line-color': COLORS.hot, 'line-width': 3 } });
  add({ id: 'draw-p', type: 'circle', source: 'draw', filter: ['==', ['geometry-type'], 'Point'], paint: { 'circle-radius': 6, 'circle-color': '#fff', 'circle-stroke-color': COLORS.hot, 'circle-stroke-width': 3 } });
  add({ id: 'drag', type: 'circle', source: 'drag', paint: { 'circle-radius': 10, 'circle-color': '#fff', 'circle-stroke-color': COLORS.route, 'circle-stroke-width': 4 } });
}
const data = (id: string, d: FC) => (map?.getSource(id) as GeoJSONSource | undefined)?.setData(d);

let driven: { points: LngLat[]; cum: number[]; along: number } | null = null;
/** While navigating, the part already driven is taken off the blue line and left in grey. */
export function setDriven(d: typeof driven) { driven = d; drawRoute(activeRoute(get())?.points); }
function drawRoute(points?: LngLat[]) {
  if (!points) { data('route', EMPTY); return data('done', EMPTY); }
  if (!driven || driven.points !== points) { data('route', fc([line(points, { color: COLORS.route })])); return data('done', EMPTY); }
  const { cum, along } = driven, here = pointAt(points, cum, along); let i = cum.findIndex((x) => x > along); if (i < 0) i = points.length;
  data('done', fc([line([...points.slice(0, i), here])])); data('route', i < points.length ? fc([line([here, ...points.slice(i)], { color: COLORS.route })]) : EMPTY);
}
let mePin: Marker | null = null;
export function placeMe(point: LngLat | null, heading?: number | null) {
  if (!map || !point) { mePin?.remove(); mePin = null; return; }
  if (!mePin) { const d = document.createElement('div'); d.className = 'me-pin'; mePin = new Marker({ element: d, rotationAlignment: 'map', pitchAlignment: 'map' }).setLngLat(point).addTo(map); }
  mePin.setLngLat(point).setRotation(heading ?? 0); mePin.getElement().classList.toggle('dir', heading != null);
}
export function paint() {
  if (!map) return;
  const s = get(), r = activeRoute(s);
  data('alts', fc((s.nav ? [] : (s.plan?.routes ?? [])).filter((x) => x.id !== s.routeId).map((x) => line(x.points, { id: x.id }))));
  drawRoute(r?.points);
  data('feat', r && s.highlight ? fc(r.features.filter((f) => f.type === s.highlight && f.facts?.state !== 'none').flatMap((f) => (f.type === 'serviceRoad' ? [line(r.points.slice(f.from, f.to + 1), { color: SERVICE[f.facts!.state as 'open'] })] : [...(f.to > f.from ? [line(r.points.slice(f.from, f.to + 1))] : []), pt(f.at)]))) : EMPTY);
  data('areas', fc(s.items.exclusion.filter((x) => x.enabled && x.polygon).map((x) => poly(x.polygon!, { id: x.id }))));
  data('service', s.settings.showService ? service : EMPTY);
  data('explored', s.settings.showExplored && !s.nav ? fc(s.items.trip.filter((t) => t.line && t.line.length > 1).map((t) => line(t.line!))) : EMPTY);
  data('draw', s.draw ? fc([...(s.draw.mode === 'circle' && s.draw.points[0] ? [poly(circle(s.draw.points[0], s.draw.radius))] : s.draw.points.length > 2 ? [poly(s.draw.points)] : s.draw.points.length > 1 ? [line(s.draw.points)] : []), ...s.draw.points.map((p) => pt(p))]) : EMPTY);
  paintPoints();
}
let reports: { lon: number; lat: number; id: string; status: string }[] = [];
export const lastReports = () => reports;
function paintPoints() {
  const s = get();
  data('pts', fc(s.nav ? [] : [
    ...s.along.map((p) => pt([p.lon, p.lat], { color: '#5a4fa3', r: 6, t: 'place', id: p.id })),
    ...s.items.place.map((p) => pt(p.point, { color: p.tag === 'star' ? '#d19a10' : COLORS.brand, r: 7, t: 'saved', id: p.id })),
    ...s.items.entrance.map((p) => pt(p.point, { color: '#1f6f43', r: 5, t: 'entrance', id: p.id })),
    ...(s.settings.showReports ? reports.map((p) => pt([p.lon, p.lat], { color: p.status === 'confirmed' ? COLORS.hot : '#a7a7a7', r: 6, t: 'report', id: p.id })) : []),
    ...s.items.road.map((p) => pt(p.at, { color: p.feeling === 'like' ? COLORS.like : COLORS.hot, r: 4, t: 'road', id: p.id })),
  ]));
}
async function loadReports() {
  if (!map || !get().settings.showReports || map.getZoom() < 9 || !get().online) return;
  const b = map.getBounds();
  try { reports = await reportsIn([b.getWest(), b.getSouth(), b.getEast(), b.getNorth()]); paintPoints(); } catch { /* reports are an extra; the map stays usable */ }
}
const wide = () => matchMedia('(min-width: 900px)').matches;
export const pad = () => (get().nav ? { top: 140, bottom: 160, left: 30, right: 30 } : wide() ? { top: 60, bottom: 60, ...(document.dir === 'rtl' ? { right: 470, left: 70 } : { left: 470, right: 70 }) } : { top: 90, bottom: Math.min(innerHeight * 0.52, 420), ...(document.dir === 'rtl' ? { left: 76, right: 34 } : { left: 34, right: 76 }) });
export function fit(pts: LngLat[], maxZoom = 16) { if (map && pts.length) { const b = bboxOf(pts); map.fitBounds([[b[0], b[1]], [b[2], b[3]]], { padding: pad(), maxZoom, duration: matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 700 }); } }
export const fly = (p: LngLat, zoom = 15) => { if (map) map.fitBounds([p, p], { padding: pad(), maxZoom: Math.max(map.getZoom(), zoom), duration: 600 }); }; // fitBounds: its padding does not stick to the camera

const isNight = (t: string) => t === 'dark' || (t === 'auto' && matchMedia('(prefers-color-scheme: dark)').matches);

/** A label spot on every line: where the line runs alone if it does anywhere, and clear of the other labels and of both ends. */
function labelSpots(lines: LngLat[][]): LngLat[] {
  const some = lines.map((l) => { const c = cumulative(l), total = c.at(-1)!; return Array.from({ length: 60 }, (_, i) => l[c.findIndex((x) => x >= (total * (i + 1)) / 62)]!); });
  const b = bboxOf(lines.flat()), span = meters([b[0], b[1]], [b[2], b[3]]) || 1, used: LngLat[] = [lines[0]![0]!, lines[0]!.at(-1)!], near = (p: LngLat, q: LngLat[]) => Math.min(...q.map((x) => meters(p, x))) / span;
  return some.map((l, i) => { let best = l[30]!, top = -1; for (const p of l) { const v = Math.min(near(p, some.flatMap((o, j) => (j === i ? [] : o))), 0.08) + 2 * Math.min(near(p, used), 0.22); if (v > top) { top = v; best = p; } } used.push(best); return best; });
}
export default function MapView() {
  const el = useRef<HTMLDivElement>(null), markers = useRef<Marker[]>([]);
  const basemap = useStore((s) => s.settings.basemap), theme = useStore((s) => s.settings.theme), threeD = useStore((s) => s.settings.threeD), lang = useStore((s) => s.settings.lang), config = useStore((s) => s.config);
  const plan = useStore((s) => s.plan), routeId = useStore((s) => s.routeId), stops = useStore((s) => s.stops), picked = useStore((s) => s.picked), items = useStore((s) => s.items), draw = useStore((s) => s.draw), highlight = useStore((s) => s.highlight), along = useStore((s) => s.along), nav = useStore((s) => s.nav), needStart = useStore((s) => s.needStart), me = useStore((s) => s.me), serviceOn = useStore((s) => s.settings.showService), showReports = useStore((s) => s.settings.showReports), showExplored = useStore((s) => s.settings.showExplored);

  useEffect(() => {
    const s0 = get();
    const m = (map = new GLMap({ container: el.current!, style: { version: 8, sources: {}, layers: [] }, center: s0.view.center, zoom: s0.view.zoom, attributionControl: false, maxPitch: 75, locale: { 'NavigationControl.ResetBearing': tx('إعادة الاتجاه للشمال', 'Reset bearing') } }));
    m.addControl(new AttributionControl({ compact: true }), 'bottom-left');
    m.addControl(new ScaleControl({ unit: 'metric' }), 'bottom-left');
    (window as unknown as { __map: GLMap }).__map = m;
    m.on('styledata', () => { if (m.getStyle()?.layers.length) { overlays(m); paint(); } });
    m.on('moveend', () => { const c = m.getCenter(); set({ view: { center: [c.lng, c.lat], zoom: m.getZoom() } }); if (get().settings.history) void persistSession(); void loadReports(); });
    m.on('rotate', () => document.documentElement.style.setProperty('--bearing', `${-m.getBearing()}deg`));

    const pick = (p: LngLat) => { if (get().pickFor !== null) return fillSlot(get().pickFor!, { point: p, name: tx('نقطة على الخريطة', 'Point on map') }); if (!get().nav) { navigator.vibrate?.(12); set({ picked: { point: p }, panel: 'point', sheet: 'half' }); } };
    m.on('contextmenu', (e) => pick([e.lngLat.lng, e.lngLat.lat]));
    m.on('click', (e) => {
      const s = get(), p: LngLat = [e.lngLat.lng, e.lngLat.lat];
      if (s.draw) return set({ draw: { ...s.draw, points: s.draw.mode === 'circle' ? [p] : [...s.draw.points, p] } });
      if (s.nav) return;
      const near: [[number, number], [number, number]] = [[e.point.x - 8, e.point.y - 8], [e.point.x + 8, e.point.y + 8]];
      if (s.pickFor !== null) { const at = m.queryRenderedFeatures(near, { layers: ['t-poi'].filter((l) => m.getLayer(l)) })[0]; return fillSlot(s.pickFor, { point: p, name: String(at?.properties.name ?? '') || tx('نقطة على الخريطة', 'Point on map') }); }
      const hit = m.queryRenderedFeatures(near, { layers: ['pts', 'route', 'alts-hit'].filter((l) => m.getLayer(l)) })[0];
      if (hit?.layer.id === 'route') return; // the selected route is on top where routes share a road
      if (hit?.layer.id === 'alts-hit') return pickRoute(String(hit.properties.id));
      if (hit) { const [lon, lat] = (hit.geometry as GeoJSON.Point).coordinates as LngLat, id = String(hit.properties.id); const rec = [...s.items.place, ...s.items.entrance.map((x) => ({ id: x.id, name: `${x.facility} — ${x.gate}` })), ...s.along].find((x) => x.id === id); return set({ picked: { point: [lon, lat], name: rec?.name, id, kind: String(hit.properties.t) }, panel: 'point', sheet: 'half' }); }
      const poi = m.queryRenderedFeatures(near, { layers: ['t-poi'].filter((l) => m.getLayer(l)) })[0];
      if (poi) set({ picked: { point: (poi.geometry as GeoJSON.Point).coordinates as LngLat, name: String(poi.properties.name ?? '') }, panel: 'point', sheet: 'half' });
    });

    // long press (touch) and dragging the route line (touch + mouse)
    let hold: ReturnType<typeof setTimeout> | undefined, from: LngLat | null = null;
    const down = (e: MapTouchEvent | MapMouseEvent, touch: boolean) => {
      clearTimeout(hold);
      const s = get(); if (s.nav || s.draw || ('points' in e && e.points.length > 1)) return;
      const onLine = m.getLayer('route-hit') && m.queryRenderedFeatures(e.point, { layers: ['route-hit'] }).length > 0, p: LngLat = [e.lngLat.lng, e.lngLat.lat];
      const r = activeRoute(s);
      if (onLine && r && !s.loop) {
        const pr = project(r.points, cumulative(r.points), p);
        if (s.stops.every((x) => meters(x.point, pr.point) > 40)) { from = pr.point; e.preventDefault(); m.dragPan.disable(); data('drag', fc([pt(from)])); return; }
      }
      if (touch) hold = setTimeout(() => pick(p), 550);
    };
    const move = (e: MapTouchEvent | MapMouseEvent) => { clearTimeout(hold); if (from) data('drag', fc([pt([e.lngLat.lng, e.lngLat.lat])])); else if (e.type === 'mousemove') m.getCanvas().style.cursor = get().draw ? 'crosshair' : m.getLayer('route-hit') && activeRoute(get()) && m.queryRenderedFeatures(e.point, { layers: ['route-hit'] }).length ? 'grab' : m.getLayer('alts-hit') && m.queryRenderedFeatures(e.point, { layers: ['alts-hit'] }).length ? 'pointer' : ''; };
    const up = (e: MapTouchEvent | MapMouseEvent) => { clearTimeout(hold); if (!from) return; const a = from, b: LngLat = [e.lngLat.lng, e.lngLat.lat]; from = null; m.dragPan.enable(); data('drag', EMPTY); const pa = m.project(a), pb = m.project(b); if (Math.hypot(pa.x - pb.x, pa.y - pb.y) > 14) dragRoute(a, b); };
    m.on('touchstart', (e) => down(e, true)); m.on('mousedown', (e) => { if (e.originalEvent.button === 0) down(e, false); });
    m.on('touchmove', move); m.on('mousemove', move); m.on('touchend', up); m.on('mouseup', up);
    m.on('touchcancel', () => { clearTimeout(hold); from = null; m.dragPan.enable(); data('drag', EMPTY); });
    return () => { m.remove(); map = null; };
  }, []);

  useEffect(() => {
    if (!map) return;
    const maps = config?.maps ?? [], v = maps.find((x) => x.kind === 'vector');
    setArchive(v?.url ?? '/tiles/basemap.pmtiles');
    const apply = () => map?.setStyle(buildStyle({ basemap, night: isNight(theme), threeD, lang, maps }), { diff: false });
    apply(); map.easeTo({ pitch: threeD ? 55 : 0 });
    const mq = matchMedia('(prefers-color-scheme: dark)'); mq.addEventListener('change', apply);
    return () => mq.removeEventListener('change', apply);
  }, [basemap, theme, threeD, lang, config]);

  useEffect(paint, [plan, routeId, items, draw, highlight, along, nav, showReports, showExplored]);
  useEffect(() => { void loadReports(); }, [showReports, config]);
  useEffect(() => { void showService(serviceOn); }, [serviceOn]);
  useEffect(() => { const s = get(); if (s.plan?.routes.length && !s.nav) fit(s.plan.routes.flatMap((r) => r.points)); }, [plan]);
  // every suggested route carries its time; pressing the label, like pressing the line, selects that route
  useEffect(() => {
    if (!map || nav || !plan || plan.routes.length < 2) return;
    const spots = labelSpots(plan.routes.map((r) => r.points));
    const list = plan.routes.map((r, i) => { const on = r.id === routeId, d = document.createElement('button'); d.type = 'button'; d.className = `route-tag ${on ? 'on' : ''}`; d.innerHTML = '<b></b> <span></span>'; d.children[0]!.textContent = dur(r.timeMs); d.children[1]!.textContent = dist(r.distance); d.setAttribute('aria-label', tx(`${dur(r.timeMs)} ${dist(r.distance)}، اختر هذا المسار`, `${dur(r.timeMs)} ${dist(r.distance)}, choose this route`)); d.onclick = (e) => { e.stopPropagation(); pickRoute(r.id); }; const k = new Marker({ element: d, anchor: 'bottom' }).setLngLat(spots[i]!).addTo(map!); d.style.zIndex = on ? '3' : '2'; return k; });
    return () => list.forEach((k) => k.remove());
  }, [plan, routeId, nav, lang]);
  useEffect(() => { if (highlight) { const r = activeRoute(get()); const f = r?.features.filter((x) => x.type === highlight) ?? []; if (f.length) fit(f.map((x) => x.at), 15); } }, [highlight]);
  useEffect(() => { if (picked) fly(picked.point, 14); }, [picked]);
  useEffect(() => { if (needStart && stops[0]) fly(stops[0].point, 13); }, [needStart, stops]);

  useEffect(() => {
    markers.current.forEach((x) => x.remove());
    if (!map) return;
    let n = 0;
    markers.current = (nav ? stops.slice(-1) : stops).map((s) => {
      const i = stops.indexOf(s), last = i === stops.length - 1 && (i > 0 || needStart), d = document.createElement('button');
      d.type = 'button'; d.className = `stop-pin ${s.via ? 'via' : last ? 'end' : i === 0 ? 'start' : ''}`; d.textContent = s.via ? '' : last ? '◆' : i === 0 ? '●' : String(++n);
      d.setAttribute('aria-label', s.via ? tx('نقطة تشكيل المسار، اضغط لحذفها', 'Shaping point, press to remove') : (s.name ?? tx('نقطة توقف', 'Stop')));
      if (s.via) d.onclick = (e) => { e.stopPropagation(); setStops(get().stops.filter((_, k) => k !== i)); };
      const k = new Marker({ element: d, draggable: !nav }).setLngLat(s.point).addTo(map!);
      k.on('dragend', () => { const p = k.getLngLat(); setStops(get().stops.map((x, j) => (j === i ? { ...x, point: [p.lng, p.lat], name: x.via ? undefined : tx('نقطة على الخريطة', 'Point on map') } : x))); });
      return k;
    });
    if (picked) { const d = document.createElement('div'); d.className = 'pick-pin'; markers.current.push(new Marker({ element: d, anchor: 'bottom' }).setLngLat(picked.point).addTo(map)); }
  }, [stops, needStart, picked, nav, lang]);

  useEffect(() => { if (!get().nav) placeMe(me?.point ?? null, me?.heading); }, [me, nav]); // during navigation the overlay moves it on every frame
  useEffect(() => () => placeMe(null), []);
  return <div ref={el} className="map" role="application" aria-label={tx('الخريطة', 'Map')} />;
}
export type { Route };
