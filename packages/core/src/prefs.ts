import type { FeatureType, Level, PrefId, PrefParams, Text } from './types.ts';

/** Merged road attributes of one stretch of a computed route (values as returned by the engine's path details). */
export type Attrs = Record<string, string | number | boolean | null | undefined>;

export interface PrefDef {
  id: PrefId;
  group: 'road' | 'traffic' | 'environment';
  positive?: boolean; // "prefer X" wording: neutral / preferred / required
  label: Text;
  hint?: Text;
  ev: string[]; // encoded values the engine must offer
  bad?: (p: PrefParams) => string; // edge condition that is a known violation
  unknown?: (p: PrefParams) => string; // edge condition that means "not recorded"
  isBad?: (a: Attrs, p: PrefParams) => boolean; // same rules, evaluated on the finished route
  isUnknown?: (a: Attrs, p: PrefParams) => boolean;
  soft?: number; // priority factor per metre when avoided
  addSec?: number; // or: one-off cost in seconds when entering such an edge
  enter?: string; // turn_penalty condition for the one-off cost
  turn?: string; // turn_penalty condition for preferences about manoeuvres
  exemptEnds?: boolean; // locality rules cannot apply on the very first/last streets
  feature?: FeatureType;
  external?: 'weather' | 'traffic' | 'closures';
}

const UNPAVED = ['UNPAVED', 'COMPACTED', 'FINE_GRAVEL', 'GRAVEL', 'GROUND', 'DIRT', 'GRASS', 'SAND'];
const TRACKS = ['GRADE2', 'GRADE3', 'GRADE4', 'GRADE5'];
const any = (ev: string, vals: string[]) => vals.map((v) => `${ev} == ${v}`).join(' || ');
const is = (a: Attrs, ev: string, vals: string[]) => vals.includes(String(a[ev] ?? '').toUpperCase());
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const missing = (ev: string) => ({ unknown: () => `${ev} == MISSING`, isUnknown: (a: Attrs) => is(a, ev, ['MISSING', '']) });
const enumBad = (ev: string, vals: string[]) => ({ ev: [ev], bad: () => any(ev, vals), isBad: (a: Attrs) => is(a, ev, vals) });

const unpaved = {
  ev: ['surface', 'track_type'],
  bad: () => `${any('surface', UNPAVED)} || ${any('track_type', TRACKS)}`,
  isBad: (a: Attrs) => is(a, 'surface', UNPAVED) || is(a, 'track_type', TRACKS),
  unknown: () => 'surface == MISSING && track_type == MISSING',
  isUnknown: (a: Attrs) => is(a, 'surface', ['MISSING', '']) && is(a, 'track_type', ['MISSING', '']),
};
const LOCAL = ['RESIDENTIAL', 'LIVING_STREET', 'SERVICE', 'UNCLASSIFIED', 'TRACK', 'ROAD'];
const BIG = 'road_class == PRIMARY || road_class == TRUNK || road_class == MOTORWAY || road_class == SECONDARY';
const LEFT = 'change_angle < -40 && change_angle > -150';
const TURN = '(change_angle < -40 || change_angle > 40)';

export const PREFS: PrefDef[] = [
  { id: 'bridges', group: 'road', label: { ar: 'الجسور والكباري الكبيرة', en: 'Large bridges and flyovers' }, hint: { ar: 'كل جسر يزيد طوله على 130 م أو يعلو تقاطعًا، مثل جسور الدائري', en: 'Longer than 130 m, or built over a junction' }, ev: ['road_environment', 'seen_small_bridge'], bad: () => 'road_environment == BRIDGE && seen_small_bridge != YES', isBad: (a) => is(a, 'road_environment', ['BRIDGE']) && !is(a, 'seen_small_bridge', ['YES']), soft: 0.3, addSec: 240, enter: 'road_environment == BRIDGE && seen_small_bridge != YES && prev_road_environment != BRIDGE', feature: 'bridge' },
  { id: 'smallBridges', group: 'road', label: { ar: 'الجسور الصغيرة وعبّارات الأودية', en: 'Small bridges and wadi crossings' }, hint: { ar: 'جسر حتى 130 م لا يعلو طريقًا، مثل جسور وادي حنيفة', en: 'Up to 130 m and not over a road, e.g. in Wadi Hanifa' }, ev: ['seen_small_bridge', 'seen_crossing'], bad: () => 'seen_small_bridge == YES && seen_crossing != YES', isBad: (a) => is(a, 'seen_small_bridge', ['YES']) && !is(a, 'seen_crossing', ['YES']), soft: 0.6, addSec: 60, enter: 'seen_small_bridge == YES && seen_crossing != YES && prev_seen_small_bridge != YES', feature: 'smallBridge' },
  { id: 'crossings', group: 'road', label: { ar: 'عبور الشارع فوق طريق سريع', en: 'Streets that cross over a highway' }, hint: { ar: 'جسر قصير يكمل به شارعك للأمام، مثل السيل الكبير فوق الدائري الغربي. تجنبه قد يضيف كيلومترات كثيرة', en: 'A short bridge on which your street goes straight on. Avoiding it can add many kilometres' }, ...enumBad('seen_crossing', ['YES']), soft: 0.6, addSec: 60, enter: 'seen_crossing == YES && prev_seen_crossing != YES', feature: 'crossing' },
  { id: 'elevatedBridges', group: 'road', label: { ar: 'الجسور المرتفعة', en: 'Elevated bridges' }, hint: { ar: 'جسر بطبقة 2 فأعلى أو جسر معلّق؛ لا تتوفر الارتفاعات الفعلية', en: 'Layer 2+ or viaduct; real heights are not recorded' }, ...enumBad('seen_elevated', ['YES']), unknown: () => 'road_environment == BRIDGE && seen_elevated == MISSING', isUnknown: (a) => is(a, 'road_environment', ['BRIDGE']) && is(a, 'seen_elevated', ['MISSING']), soft: 0.3, addSec: 240, enter: 'seen_elevated == YES && prev_seen_elevated != YES', feature: 'bridge' },
  { id: 'tunnels', group: 'road', label: { ar: 'الأنفاق', en: 'Tunnels' }, ...enumBad('road_environment', ['TUNNEL']), soft: 0.3, addSec: 240, enter: 'road_environment == TUNNEL && prev_road_environment != TUNNEL', feature: 'tunnel' },
  { id: 'dirt', group: 'road', label: { ar: 'الطرق الترابية', en: 'Dirt roads' }, ...enumBad('surface', ['DIRT', 'GROUND']), ...missing('surface'), soft: 0.15, feature: 'dirt' },
  { id: 'sand', group: 'road', label: { ar: 'الطرق الرملية', en: 'Sandy roads' }, ...enumBad('surface', ['SAND']), ...missing('surface'), soft: 0.1, feature: 'unpaved' },
  { id: 'gravel', group: 'road', label: { ar: 'الطرق الحصوية', en: 'Gravel roads' }, ...enumBad('surface', ['GRAVEL', 'FINE_GRAVEL', 'COMPACTED']), ...missing('surface'), soft: 0.2, feature: 'unpaved' },
  { id: 'unpaved', group: 'road', label: { ar: 'الطرق غير المعبدة', en: 'Unpaved roads' }, ...unpaved, soft: 0.15, feature: 'unpaved' },
  { id: 'rough', group: 'road', label: { ar: 'الطرق الوعرة', en: 'Rough roads' }, ev: ['smoothness', 'track_type'], bad: () => `${any('smoothness', ['BAD', 'VERY_BAD', 'HORRIBLE', 'VERY_HORRIBLE', 'IMPASSABLE'])} || ${any('track_type', ['GRADE4', 'GRADE5'])}`, isBad: (a) => is(a, 'smoothness', ['BAD', 'VERY_BAD', 'HORRIBLE', 'VERY_HORRIBLE', 'IMPASSABLE']) || is(a, 'track_type', ['GRADE4', 'GRADE5']), ...missing('smoothness'), soft: 0.15 },
  { id: 'narrow', group: 'road', label: { ar: 'الطرق الضيقة', en: 'Narrow roads' }, ev: ['seen_width'], bad: (p) => `seen_width > 0 && seen_width < ${Math.round(p.narrowWidthM * 10)}`, isBad: (a, p) => Number(a.seen_width) > 0 && Number(a.seen_width) < p.narrowWidthM * 10, unknown: () => 'seen_width == 0', isUnknown: (a) => !Number(a.seen_width), soft: 0.3, feature: 'narrow' },
  { id: 'steep', group: 'road', label: { ar: 'الطرق شديدة الانحدار', en: 'Steep roads' }, ev: ['max_slope', 'average_slope'], bad: (p) => `average_slope >= ${p.steepPercent} || average_slope <= -${p.steepPercent}`, isBad: (a, p) => Math.abs(Number(a.average_slope ?? 0)) >= p.steepPercent, soft: 0.3, feature: 'steep' },
  { id: 'curvy', group: 'road', label: { ar: 'الطرق كثيرة المنعطفات', en: 'Winding roads' }, ev: ['curvature'], bad: () => 'curvature < 0.85', isBad: (a) => num(a.curvature) !== null && Number(a.curvature) < 0.85, soft: 0.4 },
  { id: 'motorways', group: 'road', label: { ar: 'الطرق السريعة', en: 'Highways' }, hint: { ar: 'السريعة، والرئيسية الكبرى بسرعة 100 فأكثر', en: 'Motorways, and trunk roads signed 100+' }, ev: ['road_class', 'max_speed'], bad: () => 'road_class == MOTORWAY || (road_class == TRUNK && max_speed >= 100 && max_speed < 250)', isBad: (a) => is(a, 'road_class', ['MOTORWAY']) || (is(a, 'road_class', ['TRUNK']) && (num(a.max_speed) ?? 0) >= 100), soft: 0.3, feature: 'motorway' },
  { id: 'tolls', group: 'road', label: { ar: 'الطرق ذات الرسوم', en: 'Toll roads' }, ...enumBad('toll', ['ALL', 'HGV']), soft: 0.3, feature: 'toll' },
  { id: 'ferries', group: 'road', label: { ar: 'السفن الناقلة للسيارات', en: 'Car ferries' }, ...enumBad('road_environment', ['FERRY']), soft: 0.2, feature: 'ferry' },
  { id: 'preferMain', group: 'road', positive: true, exemptEnds: true, label: { ar: 'الشوارع الرئيسية', en: 'Main streets' }, ...enumBad('road_class', LOCAL), soft: 0.45 },
  { id: 'preferMultilane', group: 'road', positive: true, exemptEnds: true, label: { ar: 'الطرق متعددة المسارات', en: 'Multi-lane roads' }, ev: ['seen_lanes'], bad: () => 'seen_lanes == 1', isBad: (a) => Number(a.seen_lanes) === 1, unknown: () => 'seen_lanes == 0', isUnknown: (a) => !Number(a.seen_lanes), soft: 0.5 },
  { id: 'preferPaved', group: 'road', positive: true, label: { ar: 'الطرق المعبدة', en: 'Paved roads' }, ...unpaved, soft: 0.2, feature: 'unpaved' },

  { id: 'bumps', group: 'traffic', label: { ar: 'المطبات', en: 'Speed bumps' }, ...enumBad('seen_bump', ['YES']), ...missing('seen_bump'), addSec: 60, enter: 'seen_bump == YES', feature: 'bump' },
  { id: 'roundabouts', group: 'traffic', label: { ar: 'الدوارات', en: 'Roundabouts' }, ...enumBad('seen_rb', ['YES']), addSec: 90, enter: 'seen_rb == YES && prev_seen_rb != YES', feature: 'roundabout' },
  { id: 'signals', group: 'traffic', label: { ar: 'الإشارات المرورية', en: 'Traffic signals' }, ...enumBad('seen_signal', ['YES']), ...missing('seen_signal'), addSec: 50, enter: 'seen_signal == YES', feature: 'signal' },
  { id: 'turns', group: 'traffic', label: { ar: 'الانعطافات', en: 'Turns' }, ev: ['orientation'], turn: TURN, addSec: 40, feature: 'turn' },
  { id: 'hardLefts', group: 'traffic', label: { ar: 'الانعطافات اليسرى الصعبة', en: 'Difficult left turns' }, hint: { ar: 'يسار بلا إشارة مسجلة من أو إلى طريق رئيسي', en: 'Left from/to a major road without a recorded signal' }, ev: ['orientation', 'seen_signal', 'road_class'], turn: `${LEFT} && prev_seen_signal != YES && seen_signal != YES && (${BIG} || ${BIG.replaceAll('road_class', 'prev_road_class')})`, addSec: 120, feature: 'left' },
  { id: 'uturns', group: 'traffic', label: { ar: 'الدوران للخلف', en: 'U-turns' }, ...enumBad('seen_uturn', ['YES']), turn: '(change_angle > 160 || change_angle < -160)', addSec: 180, enter: 'seen_uturn == YES', feature: 'uturn' },
  { id: 'preferSignalized', group: 'traffic', positive: true, label: { ar: 'التقاطعات المنظمة بالإشارات', en: 'Signalised junctions' }, ev: ['orientation', 'seen_signal'], turn: `${TURN} && prev_seen_signal != YES && seen_signal != YES`, addSec: 40 },
  { id: 'merges', group: 'traffic', label: { ar: 'الاندماج المروري المعقد', en: 'Complex merges' }, ev: ['seen_link', 'road_class'], turn: 'prev_seen_link == YES && seen_link == NO && (road_class == MOTORWAY || road_class == TRUNK || road_class == PRIMARY)', addSec: 90, feature: 'merge' },
  { id: 'residential', group: 'traffic', exemptEnds: true, label: { ar: 'الدخول إلى الأحياء السكنية', en: 'Cutting through neighbourhoods' }, ...enumBad('road_class', ['RESIDENTIAL', 'LIVING_STREET']), soft: 0.25, feature: 'residential' },
  { id: 'speedRange', group: 'traffic', positive: true, exemptEnds: true, label: { ar: 'نطاق سرعة محدد', en: 'Chosen speed range' }, ev: ['max_speed'], bad: (p) => `max_speed < ${p.speedMin} || (max_speed > ${p.speedMax} && max_speed < 250)`, isBad: (a, p) => num(a.max_speed) !== null && (Number(a.max_speed) < p.speedMin || (Number(a.max_speed) > p.speedMax && Number(a.max_speed) < 250)), unknown: () => 'max_speed >= 250', isUnknown: (a) => num(a.max_speed) === null || Number(a.max_speed) >= 250, soft: 0.4 },
  { id: 'works', group: 'traffic', external: 'closures', label: { ar: 'مناطق الأعمال', en: 'Road works' }, ...enumBad('seen_works', ['YES']), ...missing('seen_works'), soft: 0.2 },
  { id: 'stops', group: 'traffic', label: { ar: 'التوقفات المتوقعة', en: 'Expected stops' }, hint: { ar: 'إشارات ومطبات ودوارات', en: 'Signals, bumps and roundabouts' }, ev: ['seen_signal', 'seen_bump', 'seen_rb'], bad: () => 'seen_signal == YES || seen_bump == YES || seen_rb == YES', isBad: (a) => is(a, 'seen_signal', ['YES']) || is(a, 'seen_bump', ['YES']) || is(a, 'seen_rb', ['YES']), unknown: () => 'seen_signal == MISSING', isUnknown: (a) => is(a, 'seen_signal', ['MISSING', '']), addSec: 40, enter: 'seen_signal == YES || seen_bump == YES || (seen_rb == YES && prev_seen_rb != YES)' },

  { id: 'preferLit', group: 'environment', positive: true, label: { ar: 'الطرق المضاءة ليلًا', en: 'Lit roads at night' }, ...enumBad('seen_lit', ['NO']), ...missing('seen_lit'), soft: 0.35, feature: 'unlit' },
  { id: 'flood', group: 'environment', external: 'closures', label: { ar: 'مواقع تجمع المياه', en: 'Water-prone spots' }, ev: ['seen_flood', 'road_environment'], bad: () => 'seen_flood == YES || road_environment == FORD', isBad: (a) => is(a, 'seen_flood', ['YES']) || is(a, 'road_environment', ['FORD']), ...missing('seen_flood'), soft: 0.1, addSec: 120, enter: 'seen_flood == YES', feature: 'flood' },
  { id: 'closures', group: 'environment', external: 'closures', label: { ar: 'الطرق المغلقة', en: 'Closed roads' }, hint: { ar: 'المغلقة في الخرائط لا تُستخدم أبدًا؛ هذا الخيار للبلاغات المؤكدة والمصادر الحية', en: 'Roads closed on the map are never used; this covers confirmed reports and live feeds' }, ev: [] },
  { id: 'remote', group: 'environment', label: { ar: 'المناطق النائية', en: 'Remote areas' }, ev: ['seen_service_km'], bad: (p) => `seen_service_km >= ${p.remoteKm}`, isBad: (a, p) => Number(a.seen_service_km) >= p.remoteKm, soft: 0.35 },
  { id: 'preferServices', group: 'environment', positive: true, label: { ar: 'طرق تتوفر عليها خدمات', en: 'Roads with services' }, ev: ['seen_service_km'], bad: () => 'seen_service_km >= 3', isBad: (a) => Number(a.seen_service_km) >= 3, soft: 0.6 },
  { id: 'preferFuel', group: 'environment', positive: true, label: { ar: 'طرق عليها محطات وقود', en: 'Roads with fuel stations' }, ev: ['seen_fuel_km'], bad: (p) => `seen_fuel_km >= ${p.fuelKm}`, isBad: (a, p) => Number(a.seen_fuel_km) >= p.fuelKm, soft: 0.5 },
  { id: 'weather', group: 'environment', external: 'weather', label: { ar: 'الأحوال الجوية السيئة', en: 'Bad weather' }, ev: [] },
  { id: 'traffic', group: 'environment', external: 'traffic', label: { ar: 'الازدحام المروري', en: 'Congestion' }, ev: [] },
];
export const PREF = Object.fromEntries(PREFS.map((p) => [p.id, p])) as Record<PrefId, PrefDef>;

export const DEFAULT_PARAMS: PrefParams = { narrowWidthM: 5.5, steepPercent: 8, remoteKm: 20, fuelKm: 10, speedMin: 40, speedMax: 120 };

export function levelText(level: Level, positive = false): Text {
  if (positive) return { allow: { ar: 'بلا تفضيل', en: 'Neutral' }, avoid: { ar: 'مفضّل', en: 'Preferred' }, forbid: { ar: 'إلزامي', en: 'Required' } }[level];
  return { allow: { ar: 'مسموح', en: 'Allowed' }, avoid: { ar: 'يفضل تجنبه', en: 'Avoid' }, forbid: { ar: 'ممنوع', en: 'Forbidden' } }[level];
}
