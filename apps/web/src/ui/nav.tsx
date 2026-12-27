import { ArrowUp, ArrowUpLeft, ArrowUpRight, CornerUpLeft, CornerUpRight, Flag, Navigation, RotateCw, Undo2, Volume2, VolumeX } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { bearing, cumulative, mainRoute, meters, Navigator, pointAt, type Fix, type Instruction, type LngLat, type NavState } from '@seen/core';
import * as api from '../data/api.ts';
import { errText, HERE, ownBudget, planRequestOf, recordTrip } from '../data/actions.ts';
import { activeRoute, get, persistSession, set, setSettings, toast, tx, useStore } from '../data/store.ts';
import { map, placeMe, setDriven } from '../map/MapView.tsx';
import { platform } from '../platform/index.ts';
import { clock, Close, dist, dur } from './kit.tsx';
import { serviceText } from './route.tsx';

/** Moves the marker, the map and the counters smoothly along the route between two fixes, the way a car moves, instead of one jump a second. */
class Glide {
  private cum: number[]; private shown = -1; private fix = { along: 0, pace: 0, at: 0 }; private raf = 0; private drawn = 0; private told = 0; private turn = 0; private still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  readonly points: LngLat[]; readonly camera: (at: LngLat, bearing: number) => void; readonly tell: (along: number) => void;
  constructor(points: LngLat[], camera: Glide['camera'], tell: Glide['tell']) { this.points = points; this.camera = camera; this.tell = tell; this.cum = cumulative(points); }
  /** pace: metres per second along the route. */
  to(along: number, pace: number) { this.fix = { along, pace, at: performance.now() }; if (this.shown < 0 || Math.abs(along - this.shown) > 250) this.shown = along; if (!this.raf) { this.drawn = performance.now(); this.step(this.drawn, true); } }
  pause() { cancelAnimationFrame(this.raf); this.raf = 0; }
  private step = (now: number, first = false) => {
    const dt = Math.min(0.25, Math.max(0, (now - this.drawn) / 1000)), age = Math.min(1.5, (now - this.fix.at) / 1000), total = this.cum.at(-1)!;
    const goal = this.fix.along + this.fix.pace * age; // where the car should be by now; at most 1.5 s ahead of the last fix
    if (this.still) this.shown = this.fix.along; else this.shown = Math.min(total, Math.max(this.shown, this.shown + this.fix.pace * dt * (age < 1.5 ? 1 : 0) + (goal - this.shown) * Math.min(1, dt * 1.5)));
    this.drawn = now; const at = pointAt(this.points, this.cum, this.shown), ahead = pointAt(this.points, this.cum, Math.min(total, this.shown + 14)), back = pointAt(this.points, this.cum, Math.max(0, this.shown - 6));
    const want = meters(back, ahead) > 1 ? bearing(back, ahead) : this.turn, d = ((want - this.turn + 540) % 360) - 180; this.turn = first || this.still ? want : (this.turn + d * Math.min(1, dt * 4) + 360) % 360;
    placeMe(at, this.turn); this.camera(at, this.turn);
    if (first || now - this.told > 200) { this.told = now; setDriven({ points: this.points, cum: this.cum, along: this.shown }); this.tell(this.shown); }
    this.raf = requestAnimationFrame((t) => this.step(t));
  };
}
export function startNav(simulate: boolean) { if (activeRoute(get())) set({ nav: { simulate, startedAt: Date.now() }, picked: null, highlight: null }); }
const Sign = ({ i }: { i: Instruction | null }) => { const s = i?.sign ?? 0; if (s === 4) return <Flag />; if (s === 6) return <RotateCw />; if (Math.abs(s) === 8 || s === -98) return <Undo2 />; if (s === 7) return <ArrowUpRight />; if (s === -7) return <ArrowUpLeft />; return s < 0 ? <CornerUpLeft /> : s > 0 && s < 4 ? <CornerUpRight /> : <ArrowUp />; };

export function NavOverlay() {
  const nav = useStore((s) => s.nav)!, route = useStore(activeRoute), st = useStore((s) => s.settings), [n, setN] = useState<NavState | null>(null), [follow, setFollow] = useState(true), [off, setOff] = useState<'' | 'ask' | 'busy' | 'fail'>(''), [gps, setGps] = useState(''), [left, setLeft] = useState<ReturnType<Navigator['progress']> | null>(null), [speedUp, setSpeedUp] = useState(1);
  const moved = useRef(0), last = useRef<Fix | null>(null), engine = useRef<Navigator | null>(null), fol = useRef(true), offAt = useRef(0), done = useRef(false), hold = useRef(false), glide = useRef<Glide | null>(null), settle = useRef(0), look = useRef(true);
  fol.current = follow;
  const finish = (completed: boolean) => { if (done.current) return; done.current = true; if (route && !nav.simulate) recordTrip(route, nav.startedAt, moved.current, completed); platform.speech.stop(); glide.current?.pause(); setDriven(null); set({ nav: null }); map?.easeTo({ pitch: get().settings.threeD ? 55 : 0, bearing: 0, padding: { top: 0, bottom: 0, left: 0, right: 0 } }); };
  const say = (t: string[]) => { if (get().settings.voice) for (const x of t) void platform.speech.speak(x, get().settings.lang === 'ar' ? 'ar-SA' : 'en-US').catch(() => {}); };
  const reroute = async () => {
    const fix = last.current, e = engine.current; if (!fix || !e) return; setOff('busy');
    try {
      const s = get(), rest = e.remainingStops(s.stops), stops = [{ point: fix.point, name: HERE(), ...(fix.heading != null && (fix.speedMs ?? 0) > 3 ? { heading: Math.round(fix.heading) } : {}) }, ...(rest.length ? rest : s.stops.slice(-1))];
      const plan = await api.plan(planRequestOf(stops)), r = mainRoute(plan, ownBudget(s.draft));
      if (!r) { setOff('fail'); return; }
      set({ stops, plan, routeId: r.id }); void persistSession(); setOff('');
    } catch (x) { setOff('fail'); toast(errText(x), 'bad'); }
  };
  useEffect(() => {
    if (!route) return finish(false);
    const eng = engine.current = new Navigator(route, get().settings.lang); setN(null); setLeft(eng.progress(0));
    const g = glide.current = new Glide(route.points, (at, b) => { if (fol.current && !hold.current && map && performance.now() > settle.current && !map.isZooming()) map.jumpTo({ center: at, bearing: b }); }, (a) => setLeft(eng.progress(a))); let before: { along: number; time: number } | null = null, pace = 0;
    const view = (at: LngLat, b: number, v: number, ms = 900) => { if (!map) return; settle.current = performance.now() + ms; map.easeTo({ center: at, bearing: b, pitch: 50, zoom: v > 22 ? 15 : 16.5, padding: { top: innerHeight * 0.35, bottom: 40, left: 0, right: 0 }, duration: ms }); };
    let simStep = 0; look.current = true;
    const onFix = (f: Fix) => {
      if (last.current) { const d = meters(last.current.point, f.point); if (d < 400) moved.current += d; }
      last.current = f; setGps('');
      const s = engine.current!.update(f); setN(s); set({ me: { ...f, point: s.snapped, heading: s.heading } }); say(s.say);
      const dt = before ? (f.time - before.time) / 1000 : 0; pace = nav.simulate ? simStep : f.speedMs ?? (before && dt > 0.2 ? Math.max(0, (s.along - before.along) / dt) : pace); before = { along: s.along, time: f.time };
      const lost = s.offRoute || s.snapped === f.point;
      if (lost) { g.pause(); placeMe(f.point, s.heading); if (fol.current && !hold.current) view(f.point, s.heading, f.speedMs ?? 0, 700); } else { if (look.current) { look.current = false; view(s.snapped, s.heading, f.speedMs ?? 0); } g.to(s.along, s.arrived ? 0 : pace); }
      if (s.offRoute && !s.arrived) { const m = get().settings.reroute; if (Date.now() - offAt.current > 20000) { offAt.current = Date.now(); if (m === 'auto' && !get().locked) void reroute(); else if (m !== 'off') setOff((o) => (o === 'busy' ? o : 'ask')); } } else setOff((o) => (o === 'ask' ? '' : o));
      if (s.arrived) { say([tx('وصلت إلى وجهتك', 'You have arrived')]); toast(tx('وصلت إلى وجهتك.', 'You have arrived.')); finish(true); }
    };
    let stop: (() => void) | undefined, dead = false;
    if (nav.simulate) {
      const cum = cumulative(route.points), total = cum.at(-1)!, v = Math.max(8, total / (route.timeMs / 1000)), step = Math.max(v * 3, total / 400); let along = 0; simStep = step; setSpeedUp(Math.round(step / v));
      const tick = () => { onFix({ point: pointAt(route.points, cum, along), speedMs: v, accuracyM: 5, time: Date.now() }); along += step; if (along > total + step) clearInterval(h); };
      const h = setInterval(tick, 1000); tick(); stop = () => clearInterval(h);
    } else void platform.geo.watch(onFix, (c) => { setGps(c); }, { background: get().settings.background }).then((s) => { if (dead) s(); else stop = s; });
    return () => { dead = true; stop?.(); g.pause(); };
  }, [route?.id, route]);
  useEffect(() => {
    void platform.keepAwake(true); const free = () => setFollow(false), box = map?.getCanvasContainer(), down = () => { hold.current = true; }, up = () => { hold.current = false; };
    // the map stops following while a finger is on it, and stays where the person moved it until "follow me"
    map?.on('dragstart', free); box?.addEventListener('wheel', free, { passive: true }); box?.addEventListener('pointerdown', down); addEventListener('pointerup', up); addEventListener('pointercancel', up);
    const back = platform.onResume((a) => { if (!a && !platform.geo.backgroundSupported && !nav.simulate) void platform.notify.show(tx('الملاحة متوقفة مؤقتًا', 'Navigation paused'), tx('افتح سين للمتابعة. المتصفح يوقف الموقع في الخلفية.', 'Open SEEN to continue. Browsers stop location in the background.')); });
    return () => { void platform.keepAwake(false); map?.off('dragstart', free); box?.removeEventListener('wheel', free); box?.removeEventListener('pointerdown', down); removeEventListener('pointerup', up); removeEventListener('pointercancel', up); setDriven(null); back(); };
  }, []);
  if (!route) return null;
  const total = route.distance, now = left ?? { along: 0, remainingM: total, remainingMs: route.timeMs, next: null, toNextM: 0 }, share = Math.min(1, now.along / Math.max(1, total)), next = off ? n?.next : now.next ?? n?.next;
  const svcs = route.features.filter((f) => f.type === 'serviceRoad'), svc = svcs.find((f) => now.along >= f.alongM && now.along < f.alongM + f.lengthM), after = svc && svcs.find((f) => f.alongM >= svc.alongM + svc.lengthM - 1 && f.alongM - svc.alongM - svc.lengthM < 30), rest = svc ? svc.alongM + svc.lengthM - now.along : 0;
  const over = n?.speedKmh != null && n.limitKmh != null && n.speedKmh > n.limitKmh + 3;
  return <>
    <div className="nav-top" role="status" aria-live="polite" data-testid="nav-top"><Sign i={next ?? null} /><div className="dist">{n ? dist(now.toNextM) : tx('نحدد موقعك…', 'Locating…')}</div><div className="txt">{gps ? (gps === 'denied' ? tx('الموقع غير مسموح. فعّله من إعدادات المتصفح.', 'Location is blocked. Allow it in your settings.') : tx('إشارة الموقع ضعيفة.', 'Weak location signal.')) : <bdi>{next?.text ?? ''}</bdi>}</div>{n?.after && n.next && n.next === next && n.next.distance < 400 && <div className="then">{tx('ثم', 'Then')}: <bdi>{n.after.text}</bdi></div>}</div>
    {svc && !off && <div className={`svc ${svc.facts!.state}`} data-testid="nav-service"><b>{serviceText(svc.facts!.state!)}</b><span>{svc.facts!.state === 'none' ? after?.facts?.state === 'open' && tx(`، يبدأ بعد ${dist(rest)}`, `, starts in ${dist(rest)}`) : svc.facts!.state === 'open' ? tx(` على يمينك لمسافة ${dist(rest)}`, ` on your right for ${dist(rest)}`) : tx(` لمسافة ${dist(rest)}`, ` for ${dist(rest)}`)}</span></div>}
    {n && <div className="speed">{n.speedKmh != null && <div className={`now ${over ? 'over' : ''}`}><b>{n.speedKmh}</b>{tx('كم/س', 'km/h')}</div>}{n.limitKmh != null && <div className="limit" role="img" aria-label={tx(`السرعة المحددة ${n.limitKmh}`, `Speed limit ${n.limitKmh}`)}>{n.limitKmh}</div>}</div>}
    {nav.simulate && <div className="sim">{tx('محاكاة', 'Simulation')}{speedUp > 1 && ` ×${speedUp}`}</div>}
    {off && <div className="nav-alert msg warn stack" role="alert"><strong>{off === 'busy' ? tx('نعيد الحساب بتفضيلاتك نفسها…', 'Rerouting with the same preferences…') : off === 'fail' ? tx('تعذر إيجاد مسار بديل ضمن قيودك.', 'No new route fits your rules.') : tx('خرجت عن المسار.', 'You left the route.')}</strong>{off !== 'busy' && <div className="btns"><button className="btn main" onClick={() => void reroute()}>{tx('أعد حساب المسار', 'Reroute')}</button><button className="btn" onClick={() => setOff('')}>{tx('أكمل كما هو', 'Keep this route')}</button></div>}</div>}
    <div className="nav-bot"><div className="bar" role="progressbar" aria-label={tx('ما قطعته من الرحلة', 'Trip progress')} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(share * 100)}><i style={{ width: `${share * 100}%` }} /></div>
      <div className="eta" data-testid="eta"><b>{dur(now.remainingMs)}</b><span><strong>{dist(now.remainingM)}</strong>، {tx('الوصول', 'arrive')} {clock(Date.now() + now.remainingMs)}</span><small>{tx(`قطعت ${dist(now.along)} من ${dist(total)}`, `${dist(now.along)} of ${dist(total)} done`)}</small></div>
      {!follow && <button className="icon" onClick={() => { look.current = true; setFollow(true); }} aria-label={tx('تابع موقعي', 'Follow me')}><Navigation size={22} /></button>}
      <button className="icon" onClick={() => { setSettings({ voice: !st.voice }); platform.speech.stop(); }} aria-pressed={st.voice} aria-label={tx('الصوت', 'Voice')}>{st.voice ? <Volume2 size={22} /> : <VolumeX size={22} />}</button><Close onClick={() => finish(false)} /></div>
  </>;
}
