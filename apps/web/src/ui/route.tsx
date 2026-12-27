import { BOXED, TRIAL } from '../trial/flag.ts';
import { BookmarkPlus, Download, ListOrdered, Lock, LockOpen, MapPinned, Navigation, Play, RotateCcw, Share2, Table2, Trash2, Undo2, SlidersHorizontal, Fuel, Undo } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { PREF, toGpx, type FeatureType, type Metric, type PlanResult, type Relaxation, type Route, type RouteFeature } from '@seen/core';
import * as api from '../data/api.ts';
import { errText, pickRoute, planRequestOf, replan, setLevel, setStops, shareTrip, undo, useProfile } from '../data/actions.ts';
import { activeRoute, activeVehicle, get, profiles, save, set, setSettings, toast, tx, uid, useStore, persistSession } from '../data/store.ts';
import { fly } from '../map/MapView.tsx';
import { startNav } from './nav.tsx';
import { Body, budgetText, clock, cnt, dist, dur, Empty, Head, L, openPanel, plus, Section } from './kit.tsx';
import { Directions } from './Directions.tsx';

const FEATURE: Record<FeatureType, [string, string]> = { bridge: ['الجسور الكبيرة', 'Large bridges'], smallBridge: ['الجسور الصغيرة', 'Small bridges'], crossing: ['عبور فوق طريق سريع', 'Crossings over a highway'], tunnel: ['الأنفاق', 'Tunnels'], bump: ['المطبات', 'Speed bumps'], roundabout: ['الدوارات', 'Roundabouts'], signal: ['الإشارات', 'Signals'], left: ['الانعطافات اليسرى', 'Left turns'], uturn: ['الدوران للخلف', 'U-turns'], turn: ['الانعطافات', 'Turns'], unpaved: ['غير معبد', 'Unpaved'], dirt: ['ترابي', 'Dirt'], narrow: ['ضيق', 'Narrow'], steep: ['منحدرات', 'Steep parts'], flood: ['تجمع مياه', 'Water-prone'], unlit: ['غير مضاء', 'Unlit'], toll: ['رسوم', 'Tolls'], ferry: ['عبّارة', 'Ferry'], motorway: ['طريق سريع', 'Highway'], residential: ['أحياء سكنية', 'Neighbourhoods'], barrier: ['حواجز', 'Barriers'], merge: ['اندماجات', 'Merges'], serviceRoad: ['طرق الخدمة', 'Service roads'] };
const roleName = (r: Route, plan?: PlanResult | null) => (r.role === 'full' ? (plan?.unmet ? tx('أقصى تحقيق لتفضيلاتك', 'Closest to your wishes') : tx('يتجنب كل ما طلبته', 'Avoids all you asked')) : r.role === 'preferred' ? (plan?.routes.some((x) => x.role === 'full') ? tx('ضمن حد الوقت', 'Within your time limit') : tx('حسب تفضيلاتك', 'Matches your preferences')) : r.role === 'fastest' ? tx('الأسرع دون تفضيلات', 'Fastest, preferences ignored') : plan && r.distance < 0.9 * Math.min(...plan.routes.filter((x) => x.role !== 'fastest' && x !== r && !(x.role === 'preferred' && plan.routes.some((y) => y.role === 'full'))).map((x) => x.distance)) ? tx('الأقصر ضمن طلباتك', 'Shortest within your rules') : tx('بديل يحترم طلباتك', 'Alternative within your rules'));
export const missing = (m: Metric) => (m.state === 'noneRecorded' ? tx('لا يوجد مسجّل', 'None recorded') : tx('غير معروف', 'Unknown'));

export function RoutePanel() {
  const s = useStore((x) => x), r = activeRoute(s), [busy, setBusy] = useState(false), list = useRef<HTMLDivElement>(null);
  const { stops, plan, planning, planError, loop } = s;
  // a route chosen on the map brings its card into view
  useEffect(() => { list.current?.querySelector('[aria-checked=true]')?.scrollIntoView({ block: 'nearest', inline: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }); }, [s.routeId, plan]);
  const optimize = async () => {
    setBusy(true);
    try { const o = await api.optimize(planRequestOf(stops.filter((x) => !x.via))); const real = stops.filter((x) => !x.via); if (o.order.every((v, i) => v === i)) toast(tx('الترتيب الحالي هو الأقصر وقتًا.', 'The current order is already the quickest.')); else { setStops(o.order.map((i) => real[i]!)); toast(tx(`رُتبت المحطات ووفرت ${dur(o.beforeMs - o.afterMs)}.`, `Reordered, saving ${dur(o.beforeMs - o.afterMs)}.`), 'info', { label: tx('تراجع', 'Undo'), run: undo }); } } catch (e) { toast(errText(e), 'bad'); }
    setBusy(false);
  };
  const back = async () => {
    if (!r) return; setBusy(true);
    try {
      const { result, sameRoadShare } = await api.planBack(planRequestOf(stops), r.points);
      const pref = result.routes.find((x) => x.role === 'preferred');
      if (!pref) { toast(tx('تعذر إيجاد طريق عودة ضمن قيودك.', 'No way back fits your rules.'), 'bad'); } else {
        set((x) => ({ undo: [...x.undo, { stops: x.stops, draft: x.draft }], stops: [...stops].filter((q) => !q.via).reverse(), plan: result, routeId: pref.id, locked: false }));
        const pct = Math.round(sameRoadShare * 100); toast(pct >= 90 ? tx(`العودة على الطريق نفسه (${pct}%).`, `Back on the same road (${pct}%).`) : tx(`${pct}% من العودة على الطريق نفسه؛ الباقي تفرضه الاتجاهات النظامية أو قيودك.`, `${pct}% follows the same road; one-way rules or your limits force the rest.`)); void persistSession();
      }
    } catch (e) { toast(errText(e), 'bad'); } setBusy(false);
  };
  const saveRoute = () => { if (!plan || !r) return; const name = `${stops[0]?.name ?? tx('بداية', 'Start')} ← ${stops.at(-1)?.name ?? tx('وجهة', 'Destination')}`; save('route', { id: uid(), name: loop ? tx('جولة', 'Loop') : name, stops, result: plan, routeId: r.id, profile: s.draft, savedAt: new Date().toISOString() }); toast(tx('حُفظ المسار ويمكن فتحه دون إنترنت.', 'Saved. It opens without a connection.')); };
  const gpx = () => { if (!r) return; const u = URL.createObjectURL(new Blob([toGpx(stops.at(-1)?.name ?? 'SEEN', r.points)], { type: 'application/gpx+xml' })), a = document.createElement('a'); a.href = u; a.download = 'seen-route.gpx'; a.click(); setTimeout(() => URL.revokeObjectURL(u), 5000); };
  return <>
    <Head title={loop ? tx('جولة دائرية', 'Round trip') : tx('المسار', 'Route')}>
      <button className="icon" disabled={!s.undo.length} onClick={undo} aria-label={tx('تراجع', 'Undo')} style={{ opacity: s.undo.length ? 1 : 0.35 }}><Undo2 size={21} /></button>
      <button className="icon" onClick={() => { set({ plan: null, routeId: null, loop: null, panel: 'home', locked: false }); setStops([]); }} aria-label={tx('مسح المسار', 'Clear route')}><Trash2 size={20} /></button>
    </Head>
    <Body>
      {loop ? <div className="box"><small>{tx('تبدأ وتنتهي عند', 'Starts and ends at')}</small> <bdi>{stops[0]?.name ?? tx('نقطة على الخريطة', 'Point on map')}</bdi>
        <button className="btn wide" style={{ marginTop: 8 }} onClick={() => { set({ loop: { ...loop, seed: loop.seed + 100 } }); void replan(true); }}><RotateCcw size={18} />{tx('اقترح جولة أخرى', 'Suggest another loop')}</button></div>
        : <Directions>{stops.filter((x) => !x.via).length > 3 && <button className="btn" disabled={busy} onClick={() => void optimize()}><ListOrdered size={18} />{tx('رتّب المحطات', 'Order stops')}</button>}</Directions>}


      {planning && <div className="msg" role="status">{tx('نحسب المسارات التي تحقق تفضيلاتك…', 'Finding routes that fit your preferences…')}</div>}
      {planError && <div className="msg bad" role="alert">{planError} <button className="btn" onClick={() => void replan(true)}>{tx('أعد المحاولة', 'Try again')}</button></div>}
      {s.stale && plan && <div className="msg warn">{s.locked ? tx('المسار مقفل، وتغيرت التفضيلات بعد حسابه.', 'This route is locked and your preferences changed since.') : tx('هذا المسار محسوب سابقًا ولم يُحدّث.', 'This route was calculated earlier.')} <button className="btn" onClick={() => void replan(true)}>{tx('أعد الحساب', 'Recalculate')}</button></div>}
      {plan?.status === 'infeasible' && <Infeasible list={plan.relaxations} />}
      {plan?.status === 'overBudget' && <div className="msg warn">{tx(`قيودك الممنوعة تحتاج إلى وقت أطول من الحد الإضافي (${budgetText(s.draft.budget)}).`, `Your forbidden items need more than the extra time you allowed (${budgetText(s.draft.budget)}).`)} <button className="btn" onClick={() => openPanel('prefs')}>{tx('عدّل الحد', 'Change the limit')}</button></div>}

      {!!plan?.unmet?.length && <div className="msg warn" data-testid="unmet">{tx('لا يوجد في بيانات الخريطة طريق بين النقطتين يخلو تمامًا من: ', 'In the map data, no road between these points is entirely free of: ')}{plan.unmet.map((x) => L(PREF[x].label)).join('، ')}. {tx('طبقنا بقية طلباتك كاملة، وقللنا هذه إلى أقل حد.', 'Everything else you asked for is applied in full, and these are kept to a minimum.')}</div>}
      {plan && plan.routes.length > 0 && <div className="routes" ref={list} role="radiogroup" aria-label={tx('المسارات', 'Routes')} style={{ opacity: planning ? 0.5 : 1 }}>
        {plan.routes.map((x) => <button key={x.id} role="radio" aria-checked={x.id === s.routeId} className={`alt ${x.role}`} data-role={x.role} onClick={() => pickRoute(x.id)}>
          <span className="top"><span className="time">{dur(x.timeMs)}</span><span>{dist(x.distance)}</span><span className="role">{roleName(x, plan)}</span></span>
          {mainRoads(x) && <span className="via">{tx('عبر', 'via')} {mainRoads(x)}</span>}
          <span className="facts">{[!loop && x.role !== 'fastest' ? plus(x.extraMs, x.timeMs) : '', tx(`تطابق ${x.analysis.match}%`, `${x.analysis.match}% match`), x.analysis.metrics.bridges.value ? cnt(x.analysis.metrics.bridges.value, ['جسر كبير واحد', 'جسران كبيران', 'جسور كبيرة', 'جسرًا كبيرًا'], ['large bridge', 'large bridges']) : s.draft.levels.bridges && s.draft.levels.bridges !== 'allow' ? tx('بلا جسور كبيرة', 'no large bridges') : '', littles(x) ? cnt(littles(x), ['جسر صغير واحد', 'جسران صغيران', 'جسور صغيرة', 'جسرًا صغيرًا'], ['small bridge', 'small bridges']) : '', x.analysis.metrics.tunnels.value ? cnt(x.analysis.metrics.tunnels.value, ['نفق واحد', 'نفقان', 'أنفاق', 'نفقًا'], ['tunnel', 'tunnels']) : s.draft.levels.tunnels && s.draft.levels.tunnels !== 'allow' ? tx('بلا أنفاق', 'no tunnels') : '', x.analysis.metrics.turns.value ? cnt(x.analysis.metrics.turns.value, ['انعطاف واحد', 'انعطافان', 'انعطافات', 'انعطافًا'], ['turn', 'turns']) : ''].filter(Boolean).join('، ')}</span>
        </button>)}
      </div>}
      {r && <>
        <Summary r={r} />
        <div className="btns"><button className="btn" onClick={() => openPanel('analysis')}><Table2 size={18} />{tx('حلّل وقارن', 'Analyse')}</button></div>
        {r.role === 'fastest' && <div className="msg warn">{tx('هذا المسار للمقارنة ولا يراعي تفضيلاتك أو استبعاداتك.', 'This one is for comparison. It ignores your preferences and exclusions.')}</div>}
        <Structures r={r} /><ServiceRoads r={r} />
        <Departure />
        <div className="btns">
          <button className="btn" aria-pressed={s.locked} onClick={() => { set({ locked: !s.locked }); void persistSession(); }}>{s.locked ? <Lock size={18} /> : <LockOpen size={18} />}{s.locked ? tx('مقفل', 'Locked') : tx('اقفل المسار', 'Lock route')}</button>
          {!loop && <button className="btn" disabled={busy} onClick={() => void back()}><Undo size={18} />{tx('العودة بالطريق نفسه', 'Return same way')}</button>}
          <button className="btn" onClick={saveRoute}><BookmarkPlus size={18} />{tx('احفظ', 'Save')}</button>
          {!TRIAL && <button className="btn" onClick={() => void shareTrip()}><Share2 size={18} />{tx('شارك', 'Share')}</button>}
          <button className="btn" onClick={() => openPanel('along')}><Fuel size={18} />{tx('خدمات الطريق', 'Services')}</button>
          <button className="btn" onClick={() => openPanel('entrance')}><MapPinned size={18} />{tx('تفاصيل الوصول', 'Arrival')}</button>
          {!BOXED && <button className="btn" onClick={gpx}><Download size={18} />GPX</button>}
          {!BOXED && <button className="btn" onClick={() => startNav(true)}><Play size={18} />{tx('محاكاة', 'Simulate')}</button>}
        </div>
        <small>{tx('لتغيير المسار اسحب الخط على الخريطة.', 'Drag the line on the map to reshape the route.')}</small>
      </>}
      <div className="chips scroll" role="radiogroup" aria-label={tx('نمط القيادة', 'Driving profile')}>
        {profiles(s).map((p) => <button key={p.id} className="chip" role="radio" aria-checked={s.draft.id === p.id} onClick={() => useProfile(p.id)}>{L(p.name)}{s.draft.id === p.id && s.draftDirty ? ' *' : ''}</button>)}
      </div>
      {plan && <Notes />}
      <button className="btn wide" onClick={() => openPanel('prefs')}><SlidersHorizontal size={18} />{tx('عدّل التفضيلات', 'Edit preferences')}</button>
    </Body></>;
}
/** Small bridges of every kind: over a wadi, or carrying the street over a highway. */
const littles = (r: Route) => (r.analysis.metrics.smallBridges?.value ?? 0) + (r.analysis.metrics.crossings?.value ?? 0);
/** The two named roads a route follows longest: what tells one suggestion from another. */
function mainRoads(r: Route): string {
  const m = new Map<string, number>(); for (const i of r.instructions) if (i.street) m.set(i.street, (m.get(i.street) ?? 0) + i.distance);
  return [...m].sort((a, b) => b[1] - a[1]).slice(0, 2).map((x) => `\u2068${x[0]}\u2069`).join(tx(' ثم ', ', '));
}
/** Trip facts of the selected route. Unknown stays unknown. */
function Summary({ r }: { r: Route }) {
  const at = useStore((s) => s.departAt), loop = useStore((s) => s.loop), v = useStore(activeVehicle), k = r.analysis.metrics, [now, setNow] = useState(Date.now());
  useEffect(() => { const h = setInterval(() => setNow(Date.now()), 30000); return () => clearInterval(h); }, []);
  const n = (m?: Metric) => (!m ? tx('غير معروف', 'Unknown') : m.value === null ? missing(m) : String(m.value)), leave = at ? +new Date(at) : now;
  const rows: [string, ReactNode][] = [[tx('الوقت المتوقع', 'Travel time'), dur(r.timeMs)], [tx('المسافة', 'Distance'), dist(r.distance)], [tx('الوصول', 'Arrival'), clock(leave + r.timeMs)], [tx('متوسط السرعة', 'Average speed'), tx(`${Math.round(r.distance / r.timeMs * 3600)} كم/س`, `${Math.round(r.distance / r.timeMs * 3600)} km/h`)],
    [tx('الاستهلاك التقديري', 'Estimated use'), k.fuelUse.value === null ? missing(k.fuelUse) : `${k.fuelUse.value} ${v.fuel === 'electric' ? tx('ك.و.س', 'kWh') : tx('لتر', 'L')}`], ...(loop ? [] : [[tx('مقارنة بالأسرع', 'Versus fastest'), plus(r.extraMs, r.timeMs)] as [string, ReactNode]]),
    [tx('الإشارات', 'Signals'), n(k.signals)], [tx('الانعطافات', 'Turns'), n(k.turns)], [tx('الدوارات', 'Roundabouts'), n(k.roundabouts)], [tx('جسور كبيرة', 'Large bridges'), n(k.bridges)], [tx('جسور صغيرة', 'Small bridges'), n(k.smallBridges)], ...(k.crossings?.value ? [[tx('عبور فوق سريع', 'Highway crossings'), n(k.crossings)] as [string, ReactNode]] : []), [tx('الأنفاق', 'Tunnels'), n(k.tunnels)]];
  return <section className="box trip" data-testid="trip" aria-label={tx('معلومات الرحلة', 'Trip details')}><dl>{rows.map(([t, x]) => <div key={t}><dt>{t}</dt><dd>{x}</dd></div>)}</dl></section>;
}
/** Always in view under the route panel: what the trip costs and the button that starts it. */
export function GoBar() {
  const r = useStore(activeRoute), at = useStore((s) => s.departAt), planning = useStore((s) => s.planning); if (!r) return null;
  return <div className="go" data-testid="go"><div><b>{dur(r.timeMs)}</b> <span>{dist(r.distance)}</span><small>{tx('الوصول', 'Arrive')} {clock((at ? +new Date(at) : Date.now()) + r.timeMs)}</small></div>
    <button className="btn" disabled={planning} onClick={() => startNav(BOXED)}><Navigation size={20} />{BOXED ? tx('محاكاة الملاحة', 'Simulate navigation') : tx('ابدأ الملاحة', 'Start navigation')}</button></div>;
}
/** Every bridge and tunnel of the selected route with the facts the map records about it. Heights are rarely recorded, and that is said. */
function Structures({ r }: { r: Route }) {
  const avoiding = useStore((s) => (s.draft.levels.bridges ?? 'allow') !== 'allow'), list = r.features.filter((f) => f.type === 'smallBridge' || f.type === 'crossing' || f.type === 'bridge' || f.type === 'tunnel'), small = list.filter((f) => f.type === 'smallBridge' || f.type === 'crossing');
  if (!list.length) return null;
  const facts = (f: RouteFeature) => {
    const x = f.facts ?? {}, m = (v?: string) => (v && /^[\d.]+$/.test(v) ? tx(`${v} م`, `${v} m`) : v), over = x.over === 'water' ? tx('يمر فوق مجرى ماء', 'over a watercourse') : x.over === 'road' ? tx('يعلو طريقًا', 'over a road') : x.over === 'rail' ? tx('يعلو سكة حديد', 'over a railway') : '';
    return [tx(`الطول ${Math.round(f.lengthM).toLocaleString('en')} م`, `length ${Math.round(f.lengthM)} m`), over && x.overName ? `${over} (${x.overName})` : over,
      f.type === 'tunnel' ? (x.maxheight ? tx(`أقصى ارتفاع للمركبة ${m(x.maxheight)}`, `max vehicle height ${m(x.maxheight)}`) : tx('أقصى ارتفاع للمركبة غير مسجّل', 'vehicle height limit not recorded')) : x.height ? tx(`الارتفاع ${m(x.height)}`, `height ${m(x.height)}`) : tx('الارتفاع غير مسجّل في الخريطة', 'height not recorded'),
      x.layer && f.type !== 'tunnel' && (Number(x.layer) > 1 ? tx(`المستوى ${x.layer} فوق الأرض`, `level ${x.layer} above ground`) : tx('مستوى واحد فوق الأرض', 'one level above ground')), x.width && tx(`العرض ${m(x.width)}`, `width ${m(x.width)}`), x.lanes && tx(`المسارات ${x.lanes}`, `${x.lanes} lanes`),
      x.maxspeed && tx(`السرعة ${x.maxspeed} كم/س`, `limit ${x.maxspeed} km/h`), x.maxweight && tx(`أقصى وزن ${x.maxweight} طن`, `max weight ${x.maxweight} t`), tx(`على بعد ${dist(f.alongM)} من البداية`, `${dist(f.alongM)} from the start`)].filter(Boolean).join('، ');
  };
  return <Section title={tx('الجسور والأنفاق على هذا المسار', 'Bridges and tunnels on this route')}>
    {avoiding && small.length > 0 && !list.some((f) => f.type === 'bridge') && <div className="msg good" data-testid="small-bridges">{cnt(small.length, ['في هذا المسار جسر صغير واحد فقط', 'في هذا المسار جسران صغيران فقط', 'جسور صغيرة فقط في هذا المسار', 'جسرًا صغيرًا فقط في هذا المسار'], ['small bridge only on this route', 'small bridges only on this route'])}. {tx('لا يوجد في المسار جسر كبير مثل جسور الدائري.', 'There is no large flyover on it.')} {small.some((f) => f.facts?.over === 'road') && tx('منها ما يعبر به شارعك فوق طريق سريع مباشرة، ولا بديل للاستمرار للأمام غيره.', 'Some carry your street straight across a highway, which is the only way straight on.')}</div>}
    <div data-testid="structures">{[...small, ...list.filter((f) => !small.includes(f))].slice(0, 15).map((f, i) => <button key={i} className="row" onClick={() => { set({ highlight: f.type, sheet: 'half' }); fly(f.at, 16); }}><span className="grow"><span className="t">{f.type === 'smallBridge' ? tx('جسر صغير', 'Small bridge') : f.type === 'crossing' ? tx('عبور فوق طريق سريع', 'Crossing over a highway') : f.type === 'bridge' ? tx('جسر كبير', 'Large bridge') : tx('نفق', 'Tunnel')}{f.facts?.name && <>: <bdi>{f.facts.name}</bdi></>}</span><small>{facts(f)}</small></span></button>)}</div>
  </Section>;
}
/** Beside which parts of the highway a service road can be driven. */
function ServiceRoads({ r }: { r: Route }) {
  const list = r.features.filter((f) => f.type === 'serviceRoad'); if (!list.length) return null;
  const sum = (s: string) => list.filter((f) => f.facts?.state === s).reduce((n, f) => n + f.lengthM, 0), all = list.reduce((n, f) => n + f.lengthM, 0), open = sum('open');
  return <Section title={tx('طريق الخدمة بجانب السريع', 'Service road beside the highway')}>
    <div className={`msg ${open ? 'good' : ''}`} data-testid="service-sum">{open ? tx(`متاح للقيادة بجانب ${dist(open)} من أصل ${dist(all)} على الطريق السريع.`, `Open to drive beside ${dist(open)} of ${dist(all)} on highways.`) : tx(`لا يوجد طريق خدمة متاح مسجل بجانب ${dist(all)} على الطريق السريع.`, `No open service road is recorded beside ${dist(all)} on highways.`)}</div>
    <div data-testid="service-roads">{list.slice(0, 15).map((f, i) => <button key={i} className="row" onClick={() => { set({ highlight: 'serviceRoad', sheet: 'half' }); fly(f.at, 14); }}><span className="grow"><span className={`t svc-t ${f.facts!.state}`}>{serviceText(f.facts!.state!)}</span><small>{tx(`لمسافة ${dist(f.lengthM)}، على بعد ${dist(f.alongM)} من البداية`, `for ${dist(f.lengthM)}, ${dist(f.alongM)} from the start`)}</small></span></button>)}</div>
    <small>{tx('مستنتج من بيانات الخريطة: طريق مواز على يمين السريع وبنفس اتجاهه. لا يشمل الإغلاقات المؤقتة، فاتبع اللوحات.', 'Derived from map data: a parallel road on the right in the same direction. Temporary closures are not included; follow the signs.')}</small>
  </Section>;
}
export const serviceText = (s: string) => (s === 'open' ? tx('طريق الخدمة متاح', 'Service road open') : s === 'closed' ? tx('طريق الخدمة مغلق أو قيد الإنشاء أو خاص', 'Service road closed, under construction or private') : tx('لا يوجد طريق خدمة مسجل', 'No service road recorded'));
function Notes() {
  const plan = useStore((s) => s.plan)!;
  return <>{plan.notes.map((x, i) => <div key={i} className="msg">{L(x)}</div>)}
    {plan.unavailable.length > 0 && <div className="msg warn">{tx('لا يتوفر مصدر بيانات لتطبيق: ', 'No data source to apply: ')}{plan.unavailable.map((p) => L(PREF[p].label)).join('، ')}</div>}
    <small>{tx('الأزمنة تقديرية من السرعات المسجلة ولا تشمل الازدحام ما لم يُربط مصدر حركة.', 'Times come from recorded speeds and exclude congestion unless a traffic source is connected.')} {tx('بيانات الخريطة', 'Map data')}: <span className="ltr">{plan.data.dataDate.slice(0, 10)}</span></small></>;
}
function Departure() {
  const at = useStore((s) => s.departAt), r = useStore(activeRoute)!, now = at ? new Date(at) : new Date();
  const local = at ? new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 16) : '';
  return <div className="grid2" style={{ alignItems: 'end' }}><label className="field">{tx('وقت الانطلاق', 'Departure')}<input className="input" type="datetime-local" value={local} onChange={(e) => { set({ departAt: e.target.value ? new Date(e.target.value).toISOString() : null }); void replan(); }} /></label><div><small>{tx('الوصول المتوقع', 'Expected arrival')}</small><div style={{ fontWeight: 800, fontSize: 20 }}>{clock(now.getTime() + r.timeMs)}</div></div></div>;
}
function Infeasible({ list }: { list: Relaxation[] }) {
  const apply = (x: Relaxation) => {
    if (x.kind === 'pref' && x.id !== 'all') setLevel(x.id as keyof typeof PREF, 'avoid');
    else if (x.kind === 'exclusion') { const e = get().items.exclusion.find((y) => y.id === x.id); if (e) save('exclusion', { ...e, enabled: false }); void replan(true); }
    else if (x.kind === 'unknown') { set((s) => ({ draft: { ...s.draft, unknown: 'avoid' }, draftDirty: true })); void replan(true); }
    else if (x.kind === 'side') setStops(get().stops.map((q) => ({ ...q, side: 'any' })));
    else if (x.kind === 'vehicle') { setSettings({ useVehicle: false }); void replan(true); }
  };
  return <div className="msg bad stack" role="alert" data-testid="infeasible"><strong>{tx('لا يوجد مسار يحقق كل القيود الممنوعة.', 'No route meets all of your forbidden items.')}</strong>
    {list.length ? <><span>{tx('لم نغيّر شيئًا. يمكنك السماح بأحد هذه:', 'Nothing was changed. You can loosen one of these:')}</span>{list.map((x) => x.id === 'all' ? <span key="all">{L(x.label)}: {tx('خفف أكثر من قيد من صفحة التفضيلات.', 'loosen more than one item in Preferences.')}</span> :
      <button key={x.kind + x.id} className="btn" onClick={() => apply(x)}>{x.kind === 'pref' ? tx(`اجعل «${L(x.label)}» يفضل تجنبه`, `Change “${L(x.label)}” to avoid`) : x.kind === 'vehicle' ? tx('احسب دون قيود المركبة', 'Ignore vehicle limits') : x.kind === 'side' ? tx('الوصول من أي جهة', 'Arrive on either side') : tx(`أوقف «${L(x.label)}»`, `Turn off “${L(x.label)}”`)}{x.extraMs != null && <small>({plus(x.extraMs)})</small>}</button>)}</> : <span>{tx('قد تكون إحدى النقاط غير متصلة بشبكة الطرق المسموحة. جرّب نقطة قريبة.', 'A stop may not connect to the permitted road network. Try a nearby point.')}</span>}</div>;
}

type MK = keyof Route['analysis']['metrics'];
const ROWS: { k: MK; t: [string, string]; f?: FeatureType; fmt?: (n: number) => string }[] = [
  { k: 'bridges', t: ['الجسور الكبيرة', 'Large bridges'], f: 'bridge' }, { k: 'smallBridges', t: ['الجسور الصغيرة وعبّارات الأودية', 'Small bridges'], f: 'smallBridge' }, { k: 'crossings', t: ['عبور الشارع فوق طريق سريع', 'Crossings over a highway'], f: 'crossing' }, { k: 'tunnels', t: ['الأنفاق', 'Tunnels'], f: 'tunnel' }, { k: 'tunnelLengthM', t: ['طول الأنفاق', 'Tunnel length'], f: 'tunnel', fmt: (n) => dist(n) },
  { k: 'bumps', t: ['المطبات', 'Speed bumps'], f: 'bump' }, { k: 'roundabouts', t: ['الدوارات', 'Roundabouts'], f: 'roundabout' }, { k: 'signals', t: ['الإشارات', 'Signals'], f: 'signal' }, { k: 'turns', t: ['الانعطافات', 'Turns'], f: 'turn' }, { k: 'lefts', t: ['الانعطافات اليسرى', 'Left turns'], f: 'left' }, { k: 'uturns', t: ['الدوران للخلف', 'U-turns'], f: 'uturn' }, { k: 'merges', t: ['الاندماجات', 'Merges'], f: 'merge' },
  { k: 'pavedPct', t: ['الطرق المعبدة', 'Paved'], fmt: (n) => `${n}%` }, { k: 'dirtPct', t: ['الطرق الترابية', 'Dirt'], f: 'dirt', fmt: (n) => `${n}%` }, { k: 'narrowPct', t: ['الطرق الضيقة', 'Narrow'], f: 'narrow', fmt: (n) => `${n}%` }, { k: 'litPct', t: ['الطرق المضاءة', 'Lit'], f: 'unlit', fmt: (n) => `${n}%` },
  { k: 'ascendM', t: ['مجموع الصعود', 'Climb'], fmt: (n) => tx(`${n} م`, `${n} m`) }, { k: 'descendM', t: ['مجموع النزول', 'Descent'], fmt: (n) => tx(`${n} م`, `${n} m`) }, { k: 'maxSlopePct', t: ['أشد ميل', 'Steepest slope'], f: 'steep', fmt: (n) => `${n}%` },
  { k: 'fuelUse', t: ['استهلاك تقديري', 'Estimated energy'] }, { k: 'longestFuelGapKm', t: ['أطول مسافة دون محطة', 'Longest gap without fuel'], fmt: (n) => dist(n * 1000) },
];
const CLASS: Record<string, [string, string, string]> = { motorway: ['سريع', 'Motorway', '#c08d3a'], trunk: ['رئيسي كبير', 'Trunk', '#d8a94e'], primary: ['رئيسي', 'Primary', '#0b6f6b'], secondary: ['ثانوي', 'Secondary', '#4a9b96'], tertiary: ['فرعي', 'Tertiary', '#7d9ed0'], residential: ['سكني', 'Residential', '#8a79c9'], unclassified: ['محلي', 'Local', '#a7a7b8'], service: ['خدمة', 'Service', '#8c9a9c'], track: ['مسار بري', 'Track', '#b0794a'], other: ['غير مصنف', 'Other', '#6f7f83'] };

export function Analysis() {
  const s = useStore((x) => x), routes = s.plan?.routes ?? [], r = activeRoute(s), fuel = activeVehicle(s).fuel, [wx, setWx] = useState<{ t: string; v: string }[] | null>(null);
  if (!r || !s.plan) return <><Head title={tx('تحليل المسار', 'Route analysis')} back="home" /><Body><Empty>{tx('احسب مسارًا أولًا لعرض تحليله.', 'Get a route first to see its analysis.')}</Empty></Body></>;
  const show = (m: Metric | undefined, row: (typeof ROWS)[number], x: Route) => {
    if (!m) return <span className="unk">{tx('غير معروف', 'Unknown')}</span>; // routes saved by an earlier version
    if (m.value === null) return <span className="unk">{missing(m)}</span>;
    const t = row.k === 'fuelUse' ? `${m.value} ${fuel === 'electric' ? tx('ك.و.س', 'kWh') : tx('لتر', 'L')}` : row.fmt ? row.fmt(m.value) : String(m.value);
    const low = m.coverage !== null && m.coverage < 0.995 ? <small className="unk">{tx(`من ${Math.round(m.coverage * 100)}% معروفة`, `of ${Math.round(m.coverage * 100)}% known`)}</small> : null;
    return x.id === r.id && row.f && x.features.some((f) => f.type === row.f) ? <><button className="link" onClick={() => set({ highlight: s.highlight === row.f ? null : row.f!, sheet: 'half' })}>{t}</button>{low}</> : <>{t}{low}</>;
  };
  const feats = s.highlight ? r.features.filter((f) => f.type === s.highlight) : [];
  const weather = async () => {
    const n = 5, pts = Array.from({ length: n }, (_, i) => r.points[Math.floor(((r.points.length - 1) * i) / (n - 1))]!), t0 = s.departAt ? +new Date(s.departAt) : Date.now();
    try { const w = await api.api<{ samples: { time: string; tempC: number | null; precipMm: number | null; windKmh: number | null; visibilityM: number | null }[] }>('POST', '/api/weather', { points: pts.map((at, i) => ({ at, time: new Date(t0 + (r.timeMs * i) / (n - 1)).toISOString() })) }); setWx(w.samples.map((x) => ({ t: clock(x.time), v: [x.tempC == null ? '' : `${Math.round(x.tempC)}°`, x.precipMm == null ? '' : tx(`مطر ${x.precipMm} مم`, `rain ${x.precipMm} mm`), x.windKmh == null ? '' : tx(`رياح ${Math.round(x.windKmh)} كم/س`, `wind ${Math.round(x.windKmh)} km/h`)].filter(Boolean).join('، ') || tx('غير معروف', 'Unknown') }))); } catch (e) { toast(errText(e), 'bad'); }
  };
  return <><Head title={tx('تحليل المسار', 'Route analysis')} back="route" /><Body>
    <div className="chips" role="radiogroup" aria-label={tx('المسار', 'Route')}>{routes.map((x) => <button key={x.id} className="chip" role="radio" aria-checked={x.id === r.id} onClick={() => set({ routeId: x.id, highlight: null })}>{x.role === 'full' ? tx('تفضيلاتك كاملة', 'All avoided') : x.role === 'preferred' ? tx('تفضيلاتك', 'Yours') : x.role === 'fastest' ? tx('الأسرع', 'Fastest') : tx('بديل', 'Alternative')} {dur(x.timeMs)}</button>)}</div>
    {feats.length > 0 && <Section title={`${tx(...FEATURE[s.highlight!])} (${feats.length})`}><div className="chips">{feats.slice(0, 40).map((f, i) => <button key={i} className="chip" onClick={() => { fly(f.at, 16); set({ sheet: 'half' }); }}>{f.label ? <bdi>{f.label}</bdi> : tx(`عند ${dist(f.alongM)}`, `at ${dist(f.alongM)}`)}</button>)}</div></Section>}
    <div className="wrap"><table className="tbl" data-testid="analysis"><thead><tr><th scope="col">{tx('المؤشر', 'Metric')}</th>{routes.map((x) => <th scope="col" key={x.id}>{x.role === 'full' ? tx('تفضيلاتك كاملة', 'All avoided') : x.role === 'preferred' ? tx('تفضيلاتك', 'Yours') : x.role === 'fastest' ? tx('الأسرع', 'Fastest') : tx('بديل', 'Alternative')}</th>)}</tr></thead><tbody>
      <tr><th scope="row">{tx('الزمن', 'Time')}</th>{routes.map((x) => <td key={x.id}>{dur(x.timeMs)}{!s.loop && x.role !== 'fastest' && <small className="unk">{plus(x.extraMs, x.timeMs)}</small>}</td>)}</tr>
      <tr><th scope="row">{tx('المسافة', 'Distance')}</th>{routes.map((x) => <td key={x.id}>{dist(x.distance)}</td>)}</tr>
      <tr><th scope="row">{tx('التطابق مع تفضيلاتك', 'Preference match')}</th>{routes.map((x) => <td key={x.id}>{x.analysis.match}%<small className="unk">{tx(`ثقة ${x.analysis.matchConfidence}%`, `${x.analysis.matchConfidence}% confidence`)}</small></td>)}</tr>
      <tr><th scope="row">{tx('درجة التعقيد', 'Complexity')}</th>{routes.map((x) => <td key={x.id}>{x.analysis.complexity}/100</td>)}</tr>
      {ROWS.map((row) => <tr key={row.k} data-metric={row.k}><th scope="row">{tx(...row.t)}</th>{routes.map((x) => <td key={x.id}>{show(x.analysis.metrics[row.k], row, x)}</td>)}</tr>)}
    </tbody></table></div>
    <small>{tx('الأعداد من العناصر المسجلة في بيانات الخريطة. «لا يوجد مسجّل» لا تعني عدم وجوده في الواقع.', 'Counts come from features recorded in the map data. “None recorded” does not mean none exist.')}</small>
    <Section title={tx('أنواع الطرق', 'Road types')}><div className="bar" style={{ height: 14 }}>{Object.entries(r.analysis.roadClasses).sort((a, b) => b[1] - a[1]).map(([k, v]) => <i key={k} style={{ width: `${v * 100}%`, background: (CLASS[k] ?? CLASS.other!)[2] }} />)}</div>
      <div className="chips">{Object.entries(r.analysis.roadClasses).sort((a, b) => b[1] - a[1]).filter(([, v]) => v > 0.004).map(([k, v]) => <small key={k}><span style={{ color: (CLASS[k] ?? CLASS.other!)[2] }}>■</span> {tx(...((CLASS[k] ?? CLASS.other!).slice(0, 2) as [string, string]))} {(v * 100).toFixed(v < 0.1 ? 1 : 0)}%</small>)}</div></Section>
    {r.elevation && r.elevation.length > 2 && <Section title={tx('الارتفاع على طول الطريق', 'Elevation profile')}><Profile ele={r.elevation} /></Section>}
    <Section title={tx('مخالفات التفضيلات', 'Where it goes against you')}>{r.analysis.violations.length ? <div>{r.analysis.violations.map((x) => <div className="row" key={x.pref}><span className="grow t">{L(PREF[x.pref].label)}</span><small>{x.meters ? dist(x.meters) : cnt(x.count, ['مرة واحدة', 'مرتان', 'مرات', 'مرة'], ['time', 'times'])}</small></div>)}</div> : <div className="msg good">{tx('لا مخالفات مسجلة لتفضيلاتك.', 'Nothing recorded goes against your preferences.')}</div>}</Section>
    {r.analysis.unknowns.length > 0 && <Section title={tx('بيانات ناقصة على هذا المسار', 'Missing data on this route')}><div>{r.analysis.unknowns.map((u) => <div className="row" key={u.pref}><span className="grow t">{L(PREF[u.pref].label)}</span><small>{tx(`غير معروف على ${Math.max(1, Math.round(u.share * 100))}%`, `unknown on ${Math.max(1, Math.round(u.share * 100))}%`)}</small></div>)}</div></Section>}
    {r.analysis.vehicleDataShare !== null && <div className={`msg ${r.analysis.vehicleDataShare < 0.5 ? 'warn' : ''}`}>{tx(`حدود الارتفاع أو العرض أو الوزن مسجلة على ${Math.round(r.analysis.vehicleDataShare * 100)}% فقط من المسار. تحقق من اللوحات؛ لا نضمن ملاءمة الطريق لمركبتك.`, `Height, width or weight limits are recorded on only ${Math.round(r.analysis.vehicleDataShare * 100)}% of this route. Check road signs; suitability is not guaranteed.`)}</div>}
    <Section title={tx('الطقس والازدحام', 'Weather and traffic')}>{s.config?.live.weather ? <><button className="btn" onClick={() => void weather()}>{tx('اعرض الطقس على الطريق', 'Show weather along the route')}</button>{wx?.map((x, i) => <div className="row" key={i}><span className="t">{x.t}</span><span className="grow">{x.v}</span></div>)}</> : <div className="msg">{tx('الطقس: لا يوجد مصدر مفعّل.', 'Weather: no source is enabled.')}</div>}{!s.config?.live.traffic && <div className="msg">{tx('الازدحام: لا يوجد مصدر مفعّل.', 'Traffic: no source is enabled.')}</div>}</Section>
    <Notes />
  </Body></>;
}
function Profile({ ele }: { ele: number[] }) {
  const n = 160, v = Array.from({ length: n }, (_, i) => ele[Math.floor(((ele.length - 1) * i) / (n - 1))]!), lo = Math.min(...v), hi = Math.max(...v), h = Math.max(20, hi - lo);
  return <div className="box"><svg viewBox={`0 0 ${n} 50`} width="100%" height="90" preserveAspectRatio="none" role="img" aria-label={tx(`من ${Math.round(lo)} إلى ${Math.round(hi)} متر`, `${Math.round(lo)} to ${Math.round(hi)} metres`)}><path d={`M0,50 ${v.map((e, i) => `L${i},${(47 - ((e - lo) / h) * 42).toFixed(1)}`).join(' ')} L${n - 1},50 Z`} fill="var(--brand)" opacity=".35" /></svg><small>{tx(`من ${Math.round(lo)} م إلى ${Math.round(hi)} م، والبداية من اليسار`, `${Math.round(lo)} m to ${Math.round(hi)} m, start on the left`)}</small></div>;
}
