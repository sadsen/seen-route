import { describe, expect, it } from 'vitest';
import { arabicStep, activeExclusions, compileGraphHopper, complexityScore, DEFAULT_PARAMS, DEFAULT_PROFILES, isActive, lineHitsPolygon, Navigator, parseCommand, parseLink, planRequest, PREFS, serviceRoads, sanitizeCommand, sharePlace, shareRoute, suggest, toGpx, tripStats, type Exclusion, type LngLat, type Route } from '../src/index.ts';

const caps = new Set(PREFS.flatMap((p) => p.ev));
const plan = (levels = {}, strength = 1, extra = {}) => ({ goal: 'fastest' as const, strength, levels, params: DEFAULT_PARAMS, unknown: 'allow' as const, exclusions: [], hazards: [], ...extra });

describe('compiler', () => {
  it('every preference changes the engine model on both levels', () => {
    for (const p of PREFS.filter((p) => p.ev.length)) for (const level of ['avoid', 'forbid'] as const) {
      const { model } = compileGraphHopper(plan({ [p.id]: level }), [[46.6, 24.7]], caps);
      expect(model.priority.length + model.turn_penalty.length, `${p.id}/${level}`).toBeGreaterThan(0);
      if (level === 'forbid') expect([...model.priority.map((s) => s.multiply_by), ...model.turn_penalty.map((s) => s.add)], p.id).toSatisfy((v: string[]) => v.includes('0') || v.includes('Infinity'));
    }
  });
  it('strength 0 keeps bans and removes soft costs', () => {
    const { model } = compileGraphHopper(plan({ bridges: 'forbid', tunnels: 'avoid', turns: 'avoid' }, 0), [], caps);
    expect(model.priority).toEqual([{ if: 'road_environment == BRIDGE && seen_small_bridge != YES', multiply_by: '0' }]); expect(model.turn_penalty).toEqual([]);
  });
  it('reports unsupported data instead of ignoring it', () => expect(compileGraphHopper(plan({ steep: 'forbid' }), [], new Set()).unsupported).toEqual(['steep']));
});

describe('exclusion schedules (Riyadh clock)', () => {
  const x = (s: Partial<Exclusion>): Exclusion => ({ id: '1', kind: 'area', name: '', level: 'forbid', enabled: true, permanent: true, createdAt: '', ...s });
  it('handles windows, weekdays and midnight', () => {
    const night = x({ schedule: { days: [4], from: '22:00', to: '02:00' } }); // Thursday night
    expect(isActive(night, new Date('2026-06-04T20:00:00Z'))).toBe(true); // Thu 23:00
    expect(isActive(night, new Date('2026-06-04T22:30:00Z'))).toBe(true); // Fri 01:30
    expect(isActive(night, new Date('2026-06-05T20:00:00Z'))).toBe(false);
    expect(activeExclusions([x({ enabled: false }), x({ permanent: false, expiresAt: '2020-01-01' })], new Date())).toEqual([]);
  });
});

describe('commands', () => {
  const c = (s: string) => parseCommand(s);
  it('ودني للبيت بدون كباري ولا أنفاق', () => expect(c('ودني للبيت بدون كباري ولا أنفاق')).toMatchObject({ destination: { kind: 'saved', key: 'home' }, levels: { bridges: 'forbid', tunnels: 'forbid' }, confirm: false }));
  it('أبي طريقًا مريحًا حتى لو زاد الوقت عشر دقائق', () => expect(c('أبي طريقًا مريحًا حتى لو زاد الوقت عشر دقائق')).toMatchObject({ goal: 'comfort', budget: { kind: 'minutes', value: 10 } }));
  it('أبي طريقًا بدون مطبات قدر الإمكان', () => expect(c('أبي طريقًا بدون مطبات قدر الإمكان').levels).toEqual({ bumps: 'avoid' }));
  it('وصلني للوجهة بحيث تكون على يميني', () => { const r = c('وصلني للوجهة بحيث تكون على يميني'); expect(r.side).toBe('right'); expect(r.destination).toBeUndefined(); });
  it('أبي أتمشى لمدة ساعة وأرجع لنقطة البداية', () => expect(c('أبي أتمشى لمدة ساعة وأرجع لنقطة البداية')).toMatchObject({ roundTrip: { minutes: 60 } }));
  it('تجنب الشوارع التي لا أحبها', () => expect(c('تجنب الشوارع التي لا أحبها').avoidDisliked).toBe(true));
  it('اختر طريقًا توجد عليه محطات وقود', () => expect(c('اختر طريقًا توجد عليه محطات وقود').levels).toEqual({ preferFuel: 'avoid' }));
  it('لا تدخلني داخل الأحياء', () => expect(c('لا تدخلني داخل الأحياء').levels).toEqual({ residential: 'forbid' }));
  it('finds a searched destination and asks for confirmation', () => expect(c('ودني إلى مطار الملك خالد بدون رسوم')).toMatchObject({ destination: { kind: 'search', query: 'مطار الملك خالد' }, levels: { tolls: 'forbid' }, confirm: true }));
  it('English', () => expect(c('take me home without bridges or tunnels, avoid roundabouts')).toMatchObject({ destination: { kind: 'saved', key: 'home' }, levels: { bridges: 'forbid', tunnels: 'forbid', roundabouts: 'avoid' } }));
  it('عبور الشارع فوق طريق سريع خيار مستقل', () => expect(c('تجنب عبور الشارع فوق طريق سريع').levels).toEqual({ crossings: 'avoid' }));
  it('الجسور الصغيرة والعبّارات ليست كباري ولا سفنًا', () => { expect(c('تجنب الجسور الصغيرة').levels).toEqual({ smallBridges: 'avoid' }); expect(c('تجنب العبّارات').levels).toEqual({ smallBridges: 'avoid' }); expect(c('بدون كباري').levels).toEqual({ bridges: 'forbid' }); expect(c('avoid ferries').levels).toEqual({ ferries: 'avoid' }); });
  it('conflicts need confirmation; nonsense is empty', () => { expect(c('وصلني على يميني وعلى يساري').conflicts).toHaveLength(1); expect(c('مرحبا كيف الحال').empty).toBe(true); });
  it('external AI output is whitelisted', () => { const r = sanitizeCommand({ levels: { bridges: 'forbid', hack: 'forbid' }, goal: 'fly', route: [[1, 2]], destination: { kind: 'point', lat: 1 } }); expect(r.levels).toEqual({ bridges: 'forbid' }); expect(r.goal).toBeUndefined(); expect(r.destination).toBeUndefined(); expect(r.confirm).toBe(true); });
});

describe('links', () => {
  const P = { kind: 'point', point: [46.6753, 24.7136] };
  it.each(['24.7136, 46.6753', '٢٤٫٧١٣٦، ٤٦٫٦٧٥٣', 'geo:24.7136,46.6753', 'geo:0,0?q=24.7136,46.6753(Test)', 'https://www.google.com/maps?q=24.7136,46.6753', 'https://www.google.com/maps/@24.7136,46.6753,15z', 'https://www.google.com/maps/place/X/@24.1,46.1,15z/data=!3d24.7136!4d46.6753', 'https://maps.apple.com/?ll=24.7136,46.6753&q=X', 'https://waze.com/ul?ll=24.7136,46.6753', 'https://www.openstreetmap.org/#map=15/24.7136/46.6753', 'https://www.google.com/maps/dir/?api=1&destination=24.7136,46.6753'])('%s', (s) => expect(parseLink(s)).toMatchObject(P));
  it('short links are flagged for expansion', () => expect(parseLink('شوف https://maps.app.goo.gl/abc')).toEqual({ kind: 'short', url: 'https://maps.app.goo.gl/abc' }));
  it('own links round-trip', () => {
    expect(parseLink(sharePlace('https://x.y', [46.6753, 24.7136], 'بوابة 3'))).toMatchObject({ ...P, name: 'بوابة 3' });
    expect(parseLink(shareRoute('https://x.y', [{ point: [46.6, 24.7] }, { point: [46.7, 24.8], side: 'right' }]))).toMatchObject({ kind: 'route', stops: [{ point: [46.6, 24.7] }, { side: 'right' }] });
  });
  it('rejects garbage', () => { expect(parseLink('hello')).toBeNull(); expect(parseLink('99.9, 200')).toBeNull(); });
  it('gpx escapes', () => expect(toGpx('<a>', [[1, 2]])).not.toContain('<a>'));
});

describe('navigation', () => {
  const points: LngLat[] = [[46.6, 24.7], [46.61, 24.7], [46.61, 24.71]];
  const ins = (text: string, from: number, to: number, distance: number) => ({ text, sign: 0, street: '', distance, timeMs: distance * 60, from, to });
  const route = { points, timeMs: 126000, distance: 2122, instructions: [ins('go', 0, 1, 1010), ins('turn left', 1, 2, 1112), ins('arrive', 2, 2, 0)], details: { max_speed: [[0, 2, 60]] }, features: [{ type: 'bump', from: 0, to: 0, at: points[0], lengthM: 0, alongM: 500 }] } as unknown as Route;
  const fix = (x: number, y: number, h = 90) => ({ point: [x, y] as LngLat, speedMs: 15, heading: h, time: 0, accuracyM: 5 });
  it('progresses, announces and warns', () => {
    const n = new Navigator(route, 'en');
    const a = n.update(fix(46.604, 24.70002));
    expect(a.offRoute).toBe(false); expect(a.toNextM).toBeGreaterThan(550); expect(a.toNextM).toBeLessThan(650); expect(a.limitKmh).toBe(60); expect(a.speedKmh).toBe(54);
    expect(a.say).toEqual(['In 600 meters, turn left', 'Speed bump ahead']);
    expect(n.update(fix(46.6041, 24.7)).say).toEqual([]);
    expect(n.update(fix(46.61, 24.7099, 0)).arrived).toBe(true);
  });
  it('detects leaving the route after consecutive fixes only', () => {
    const n = new Navigator(route, 'ar'); n.update(fix(46.602, 24.7));
    const s = [1, 2, 3].map(() => n.update(fix(46.604, 24.703)).offRoute); expect(s).toEqual([false, false, true]);
  });
  it('one stale position near the destination neither jumps nor arrives; two fixes there do', () => {
    const end = route.points.at(-1)!, n = new Navigator(route, 'ar'), s = n.update(fix(end[0], end[1])); expect(s.arrived).toBe(false); expect(s.along).toBeLessThan(50);
    const t = n.update(fix(route.points[0]![0], route.points[0]![1])); expect(t.arrived).toBe(false); expect(t.offRoute).toBe(false);
    const m = new Navigator(route, 'ar'); expect([0, 1, 2].map(() => m.update(fix(end[0], end[1])).arrived).at(-1)).toBe(true);
  });
  it('counts down between two fixes', () => { const n = new Navigator(route, 'ar'), s = n.update(fix(46.602, 24.7)), a = n.progress(s.along), b = n.progress(s.along + 50); expect(a.remainingM).toBeCloseTo(s.remainingM, 3); expect(a.remainingMs).toBeCloseTo(s.remainingMs, 0); expect(a.remainingM - b.remainingM).toBeCloseTo(50, 3); expect(b.remainingMs).toBeLessThan(a.remainingMs); expect(n.progress(1e9).remainingM).toBe(0); expect(n.progress(1e9).remainingMs).toBeLessThan(1); });
  it('detects driving the wrong way', () => { const n = new Navigator(route, 'ar'); const s = [0, 1, 2].map((i) => n.update(fix(46.604 - i * 0.0002, 24.7, 270)).offRoute); expect(s[2]).toBe(true); });
});

describe('misc', () => {
  it('profiles: 14 built-in, valid for the API', () => { expect(DEFAULT_PROFILES).toHaveLength(14); for (const profile of DEFAULT_PROFILES) expect(() => planRequest({ stops: [{ point: [46, 24] }, { point: [47, 24] }], profile })).not.toThrow(); });
  it('validation rejects bad input', () => { for (const bad of [null, {}, { stops: [{ point: [200, 1] }, { point: [1, 1] }], profile: DEFAULT_PROFILES[0] }, { stops: [{ point: [46, 24] }, { point: [46, 24] }], profile: { ...DEFAULT_PROFILES[0], levels: { 'x || true': 'forbid' } } }]) expect(() => planRequest(bad)).toThrow(); });
  it('suggestions never touch or propose bans', () => {
    const t = (level: 'avoid' | 'forbid') => Array.from({ length: 4 }, () => ({ at: '', pref: 'bumps' as const, level }));
    expect(suggest(t('avoid'), {})).toEqual([{ pref: 'bumps', level: 'avoid', times: 4 }]); expect(suggest(t('avoid'), { bumps: 'forbid' })).toEqual([]); expect(suggest(t('forbid'), {})).toEqual([]);
  });
  it('stats and complexity', () => { expect(tripStats([]).count).toBe(0); expect(complexityScore({ turns: 0, lefts: 0, uturns: 0, roundabouts: 0, merges: 0, signals: 0, km: 5 })).toBe(0); expect(complexityScore({ turns: 20, lefts: 8, uturns: 2, roundabouts: 3, merges: 1, signals: 9, km: 5 })).toBeGreaterThan(80); });
  it('polygon crossing without a vertex inside', () => expect(lineHitsPolygon([[0, 0], [10, 0]], [[4, -1], [5, -1], [5, 1], [4, 1], [4, -1]])).toBe(true));
});

describe('command parser: destinations without a preposition', () => {
  it('reads the place name directly after the verb', () => {
    const c = parseCommand('وصلني مطار الملك خالد وتجنب المطبات');
    expect(c.destination).toEqual({ kind: 'search', query: 'مطار الملك خالد' }); expect(c.levels.bumps).toBe('avoid');
    expect(parseCommand('خذني بدون جسور').destination).toBeUndefined(); expect(parseCommand('ودني من طريق مريح').destination).toBeUndefined();
  });
});

describe('Arabic driving steps', () => {
  it('never calls left "الشمال" and names the roundabout exit', () => {
    for (const x of [-98, -8, -7, -3, -2, -1, 0, 1, 2, 3, 4, 5, 6, 7, 8]) expect(arabicStep(x, 'طريق العروبة', 2)).not.toMatch(/الشمال|[A-Za-z]/);
    expect(arabicStep(-7)).toBe('الزم اليسار'); expect(arabicStep(6, '', 2)).toBe('عند الدوار خذ المخرج الثاني');
  });
});

describe('service roads beside highways', () => {
  const pts = Array.from({ length: 101 }, (_, i): [number, number] => [46 + i / 1012.35, 0]), cum = pts.map((_, i) => i * 100), m = 100; // ten kilometres, a point every 100 m
  const seg = (a: number, b: number, road_class: string, seen_link = 'NO') => ({ from: a / m, to: b / m, meters: b - a, attrs: { road_class, seen_link } });
  const row = (alongM: number, subtype: string) => ({ type: 'frontage', subtype, lat: 0, lon: 46, alongM });
  const run = (segs: ReturnType<typeof seg>[], rows: ReturnType<typeof row>[] | null) => serviceRoads(pts, segs, rows, cum).map((f) => [f.facts!.state, f.alongM, f.lengthM]);
  it('gives each stretch its state, also when the route joins between two rows', () => expect(run([seg(0, 1000, 'PRIMARY'), seg(1000, 9000, 'MOTORWAY'), seg(9000, 10000, 'SECONDARY')], [row(1200, 'open;was=open'), row(4000, 'closed;was=open'), row(6000, 'none;was=closed')])).toEqual([['open', 1000, 3000], ['closed', 4000, 2000], ['none', 6000, 3000]]));
  it('ignores a break shorter than 200 m between equal stretches', () => expect(run([seg(0, 5000, 'TRUNK')], [row(0, 'open;was=open'), row(2000, 'none;was=open'), row(2150, 'open;was=none')])).toEqual([['open', 0, 5000]]));
  it('says nothing on ramps, on ordinary roads and where the data has no rows', () => { expect(run([seg(0, 5000, 'MOTORWAY', 'YES')], [row(100, 'open;was=open')])).toEqual([]); expect(run([seg(0, 5000, 'PRIMARY')], [row(100, 'open;was=open')])).toEqual([]); expect(run([seg(0, 5000, 'MOTORWAY')], null)).toEqual([]); });
});
