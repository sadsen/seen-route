import type { StyleSpecification, LayerSpecification, SourceSpecification } from 'maplibre-gl';
import arabicFont from '@fontsource-variable/cairo/files/cairo-arabic-wght-normal.woff2?url';
import latinFont from '@fontsource-variable/cairo/files/cairo-latin-wght-normal.woff2?url';
import type { Lang } from '@seen/core';
import type { MapSource } from '../data/api.ts';

const light = { land: '#eef2ef', water: '#a9cdd6', park: '#cfe3cf', built: '#e7e9e3', sand: '#efe9d8', mil: '#e6dfdc', farm: '#e1ead5', bld: '#dadfdb', road: '#ffffff', roadCase: '#c9d3d0', main: '#f8e3b0', mainCase: '#d8b96e', mw: '#f1c27a', mwCase: '#c08d3a', tunnel: '#d5dbd9', unpaved: '#c7ab83', text: '#24393f', sub: '#5b7076', halo: '#f7faf8', border: '#7b8f94' };
const dark: typeof light = { land: '#14252a', water: '#0b3a47', park: '#1a3830', built: '#182b30', sand: '#22302d', mil: '#26292e', farm: '#1a322b', bld: '#22383e', road: '#35505a', roadCase: '#0f1e22', main: '#5a6a5f', mainCase: '#101f22', mw: '#8a7444', mwCase: '#101f22', tunnel: '#28404a', unpaved: '#6d5a40', text: '#d6e4e4', sub: '#93aab0', halo: '#0e1b1f', border: '#5f7c84' };

type Exp = unknown[];
const cls = (...c: string[]): Exp => ['in', ['get', 'class'], ['literal', c]];
const width = (a: number, b: number, c: number): Exp => ['interpolate', ['exponential', 1.5], ['zoom'], 8, a, 13, b, 18, c];
export const FONT = ['Cairo'];

export interface StyleOptions { basemap: 'vector' | 'satellite' | 'hybrid' | 'terrain'; night: boolean; threeD: boolean; lang: Lang; maps: MapSource[] }

export function buildStyle(o: StyleOptions): StyleSpecification {
  const c = o.night ? dark : light;
  const vec = o.maps.find((m) => m.kind === 'vector'), sat = o.maps.find((m) => m.kind === 'satellite'), dem = o.maps.find((m) => m.kind === 'terrain');
  const useSat = (o.basemap === 'satellite' || o.basemap === 'hybrid') && !!sat, roads = !useSat || o.basemap === 'hybrid', useDem = !!dem && (o.basemap === 'terrain' || o.threeD);
  const sources: Record<string, SourceSpecification> = {
    base: { type: 'vector', tiles: ['seen://{z}/{x}/{y}'], minzoom: 0, maxzoom: vec?.maxzoom ?? 14, attribution: vec?.attribution ?? '© OpenStreetMap contributors' },
  };
  if (useSat) sources.sat = { type: 'raster', tiles: [sat!.url], tileSize: 256, maxzoom: sat!.maxzoom, attribution: sat!.attribution };
  if (useDem) { const d = { type: 'raster-dem' as const, tiles: [dem!.url], tileSize: 256, maxzoom: dem!.maxzoom, encoding: 'terrarium' as const, attribution: dem!.attribution }; sources.dem = d; sources.hill = { ...d }; }
  const name: Exp = o.lang === 'ar' ? ['coalesce', ['get', 'name_ar'], ['get', 'name'], ['get', 'name_en']] : ['coalesce', ['get', 'name_en'], ['get', 'name']];
  const L: unknown[] = [];
  const add = (l: Record<string, unknown>) => L.push({ source: 'base', ...l });
  const MW = ['motorway', 'trunk', 'motorway_link', 'trunk_link'], MAIN = ['primary', 'secondary', 'primary_link', 'secondary_link'], MINOR = ['tertiary', 'tertiary_link', 'residential', 'unclassified', 'living_street', 'road'], SMALL = ['service', 'track', 'pedestrian', 'footway', 'path'];

  L.push({ id: 'bg', type: 'background', paint: { 'background-color': c.land } });
  if (useSat) L.push({ id: 'sat', type: 'raster', source: 'sat' });
  if (!useSat) {
    const lu = (id: string, kinds: string[], color: string) => add({ id, type: 'fill', 'source-layer': 'landuse', filter: ['in', ['get', 'kind'], ['literal', kinds]], paint: { 'fill-color': color } });
    lu('built', ['residential', 'commercial', 'retail', 'industrial', 'university', 'school', 'education', 'hospital', 'parking', 'aerodrome', 'apron', 'stadium'], c.built);
    lu('sand', ['sand', 'beach', 'scrub'], c.sand); lu('mil', ['military'], c.mil); lu('farm', ['farmland', 'orchard'], c.farm);
    lu('park', ['park', 'garden', 'nature_reserve', 'forest', 'wood', 'grass', 'golf_course', 'pitch', 'recreation_ground', 'cemetery'], c.park);
    add({ id: 'water', type: 'fill', 'source-layer': 'water', paint: { 'fill-color': c.water } });
  }
  if (useDem && o.basemap === 'terrain') L.push({ id: 'hills', type: 'hillshade', source: 'hill', paint: { 'hillshade-exaggeration': 0.55, 'hillshade-shadow-color': o.night ? '#02080a' : '#5b6b66', 'hillshade-highlight-color': o.night ? '#41606a' : '#ffffff' } });
  if (!useSat) add({ id: 'bld', type: 'fill', 'source-layer': 'buildings', minzoom: 14, maxzoom: o.threeD ? 14.5 : 24, paint: { 'fill-color': c.bld, 'fill-opacity': ['interpolate', ['linear'], ['zoom'], 14, 0, 15, 1] } });

  // roads: tunnels, surface, bridges — so stacked junctions read correctly
  if (roads) for (const [lvl, f] of [['tun', ['has', 'tunnel']], ['sur', ['all', ['!', ['has', 'tunnel']], ['!', ['has', 'bridge']]]], ['bri', ['has', 'bridge']]] as [string, Exp][]) {
    const road = (id: string, k: string[], fill: string, line: string, w: [number, number, number], minzoom: number) => {
      const filter = ['all', f, cls(...k)], [a, b, d] = w, lay = { 'line-cap': lvl === 'bri' ? 'butt' : 'round', 'line-join': 'round' };
      add({ id: `${id}-case-${lvl}`, type: 'line', 'source-layer': 'roads', minzoom: Math.max(minzoom, 9), filter, layout: lay, paint: { 'line-color': lvl === 'bri' ? c.border : line, 'line-width': width(a + 0.6, b + (lvl === 'bri' ? 2.6 : 1.4), d + 3), ...(lvl === 'tun' ? { 'line-dasharray': [2, 1.5] } : {}), 'line-opacity': useSat ? 0.5 : 1 } });
      add({ id: `${id}-${lvl}`, type: 'line', 'source-layer': 'roads', minzoom, filter, layout: lay, paint: { 'line-color': lvl === 'tun' ? c.tunnel : ['case', ['has', 'unpaved'], c.unpaved, fill], 'line-width': width(a, b, d), 'line-opacity': useSat ? 0.55 : 1 } });
    };
    road('small', SMALL, c.road, c.roadCase, [0.2, 0.8, 7], 13);
    road('minor', MINOR, c.road, c.roadCase, [0.3, 1.8, 15], 11);
    road('main', MAIN, c.main, c.mainCase, [0.7, 3.4, 21], 8);
    road('mw', MW, c.mw, c.mwCase, [1.4, 4.2, 25], 5);
  }
  if (roads) add({ id: 'rail', type: 'line', 'source-layer': 'roads', minzoom: 9, filter: cls('rail'), paint: { 'line-color': c.border, 'line-width': 1.2, 'line-dasharray': [4, 2] } });
  if (roads) add({ id: 'aero', type: 'line', 'source-layer': 'roads', minzoom: 11, filter: cls('runway', 'taxiway'), paint: { 'line-color': c.roadCase, 'line-width': width(1, 6, 40) } });
  add({ id: 'border', type: 'line', 'source-layer': 'boundaries', paint: { 'line-color': c.border, 'line-width': 1.2, 'line-dasharray': [3, 2] } });
  if (o.threeD) {
    const height: Exp = ['to-number', ['coalesce', ['get', 'height'], '0'], 0], levels: Exp = ['to-number', ['coalesce', ['get', 'levels'], '0'], 0];
    // buildings without a recorded height or level count stay flat: no invented heights
    add({ id: 'bld3d', type: 'fill-extrusion', 'source-layer': 'buildings', minzoom: 14.5, paint: { 'fill-extrusion-color': c.bld, 'fill-extrusion-opacity': 0.85, 'fill-extrusion-height': ['case', ['>', height, 0], height, ['*', 3.2, levels]] } });
  }

  const ink = useSat ? '#ffffff' : c.text, halo = useSat ? '#0b1a1e' : c.halo;
  const text = (id: string, layer: string, minzoom: number, filter: Exp | null, size: unknown, extra: Record<string, unknown> = {}, color = ink) => add({ id, type: 'symbol', 'source-layer': layer, minzoom, ...(filter ? { filter } : {}), layout: { 'text-field': name, 'text-font': FONT, 'text-size': size, 'text-max-width': 8, ...extra }, paint: { 'text-color': color, 'text-halo-color': halo, 'text-halo-width': 1.6 } });
  text('t-road', 'roads', 11.5, cls(...MW, ...MAIN), ['interpolate', ['linear'], ['zoom'], 12, 10.5, 17, 14], { 'symbol-placement': 'line', 'symbol-spacing': 320 });
  text('t-minor', 'roads', 15, cls(...MINOR), ['interpolate', ['linear'], ['zoom'], 15, 10, 18, 13], { 'symbol-placement': 'line', 'symbol-spacing': 260 }, useSat ? ink : c.sub);
  text('t-poi', 'pois', 15.5, ['!=', ['get', 'kind'], 'parking'], 11, { 'text-optional': true, 'text-padding': 8 }, useSat ? ink : c.sub);
  text('t-hood', 'places', 10.5, ['in', ['get', 'kind'], ['literal', ['suburb', 'neighbourhood', 'quarter']]], ['interpolate', ['linear'], ['zoom'], 11, 11, 15, 15], { 'text-padding': 6 }, useSat ? ink : c.sub);
  text('t-vill', 'places', 9, ['in', ['get', 'kind'], ['literal', ['village', 'hamlet', 'locality']]], 11.5, {}, useSat ? ink : c.sub);
  text('t-town', 'places', 6.5, ['==', ['get', 'kind'], 'town'], ['interpolate', ['linear'], ['zoom'], 7, 11, 12, 16]);
  text('t-city', 'places', 4, ['==', ['get', 'kind'], 'city'], ['interpolate', ['linear'], ['zoom'], 4, 12, 11, 21], { 'symbol-sort-key': ['-', 0, ['coalesce', ['get', 'pop'], 0]] });

  return {
    version: 8, name: 'SEEN', sources, layers: L as LayerSpecification[],
    // Cairo is bundled with the app, so labels work offline and no glyph server is contacted
    'font-faces': { Cairo: [{ url: new URL(arabicFont, location.href).href, 'unicode-range': ['U+0600-06FF', 'U+0750-077F', 'U+0870-088E', 'U+FB50-FDFF', 'U+FE70-FEFC'] }, { url: new URL(latinFont, location.href).href, 'unicode-range': ['U+0000-05FF', 'U+2000-206F'] }] } as never,
    ...(o.threeD && useDem ? { terrain: { source: 'dem', exaggeration: 1.2 } } : {}),
    sky: o.night ? { 'sky-color': '#0b1a1e', 'horizon-color': '#1d3a42', 'fog-color': '#14252a' } : { 'sky-color': '#9cc3cf', 'horizon-color': '#e6efec', 'fog-color': '#eef2ef' },
  };
}
