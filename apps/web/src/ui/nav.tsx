import { ArrowUp, ArrowUpLeft, ArrowUpRight, CornerUpLeft, CornerUpRight, Flag, Navigation, RotateCw, Undo2, Volume2, VolumeX } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { cumulative, meters, Navigator, pointAt, type Fix, type Instruction, type NavState } from '@seen/core';
import * as api from '../data/api.ts';
import { errText, planRequestOf, recordTrip } from '../data/actions.ts';
import { activeRoute, get, persistSession, set, setSettings, toast, tx, useStore } from '../data/store.ts';
import { map } from '../map/MapView.tsx';
import { platform } from '../platform/index.ts';
import { clock, Close, dist, dur } from './kit.tsx';

export function startNav(simulate: boolean) { if (activeRoute(get())) set({ nav: { simulate, startedAt: Date.now() }, picked: null, highlight: null }); }
const Sign = ({ i }: { i: Instruction | null }) => { const s = i?.sign ?? 0; if (s === 4) return <Flag />; if (s === 6) return <RotateCw />; if (Math.abs(s) === 8 || s === -98) return <Undo2 />; if (s === 7) return <ArrowUpRight />; if (s === -7) return <ArrowUpLeft />; return s < 0 ? <CornerUpLeft /> : s > 0 && s < 4 ? <CornerUpRight /> : <ArrowUp />; };

export function NavOverlay() {
  const nav = useStore((s) => s.nav)!, route = useStore(activeRoute), st = useStore((s) => s.settings), [n, setN] = useState<NavState | null>(null), [follow, setFollow] = useState(true), [off, setOff] = useState<'' | 'ask' | 'busy' | 'fail'>(''), [gps, setGps] = useState('');
  const moved = useRef(0), last = useRef<Fix | null>(null), engine = useRef<Navigator | null>(null), fol = useRef(true), offAt = useRef(0), done = useRef(false);
  fol.current = follow;
  const finish = (completed: boolean) => { if (done.current) return; done.current = true; if (route && !nav.simulate) recordTrip(route, nav.startedAt, moved.current, completed); platform.speech.stop(); set({ nav: null }); map?.easeTo({ pitch: get().settings.threeD ? 55 : 0, bearing: 0, padding: { top: 0, bottom: 0, left: 0, right: 0 } }); };
  const say = (t: string[]) => { if (get().settings.voice) for (const x of t) void platform.speech.speak(x, get().settings.lang === 'ar' ? 'ar-SA' : 'en-US').catch(() => {}); };
  const reroute = async () => {
    const fix = last.current, e = engine.current; if (!fix || !e) return; setOff('busy');
    try {
      const s = get(), rest = e.remainingStops(s.stops), stops = [{ point: fix.point, name: tx('موقعي', 'My location'), ...(fix.heading != null && (fix.speedMs ?? 0) > 3 ? { heading: Math.round(fix.heading) } : {}) }, ...(rest.length ? rest : s.stops.slice(-1))];
      const plan = await api.plan(planRequestOf(stops)), r = plan.routes.find((x) => x.role === 'preferred');
      if (!r) { setOff('fail'); return; }
      set({ stops, plan, routeId: r.id }); void persistSession(); setOff('');
    } catch (x) { setOff('fail'); toast(errText(x), 'bad'); }
  };
  useEffect(() => {
    if (!route) return finish(false);
    engine.current = new Navigator(route, get().settings.lang); setN(null);
    const onFix = (f: Fix) => {
      if (last.current) { const d = meters(last.current.point, f.point); if (d < 400) moved.current += d; }
      last.current = f; setGps('');
      const s = engine.current!.update(f); setN(s); set({ me: { ...f, point: s.snapped, heading: s.heading } }); say(s.say);
      if (fol.current && map) map.easeTo({ center: s.snapped, bearing: s.heading, pitch: 50, zoom: (f.speedMs ?? 0) > 22 ? 15 : 16.5, padding: { top: innerHeight * 0.35, bottom: 40, left: 0, right: 0 }, duration: 900, easing: (x) => x });
      if (s.offRoute && !s.arrived) { const m = get().settings.reroute; if (Date.now() - offAt.current > 20000) { offAt.current = Date.now(); if (m === 'auto' && !get().locked) void reroute(); else if (m !== 'off') setOff((o) => (o === 'busy' ? o : 'ask')); } } else setOff((o) => (o === 'ask' ? '' : o));
      if (s.arrived) { say([tx('وصلت إلى وجهتك', 'You have arrived')]); toast(tx('وصلت إلى وجهتك.', 'You have arrived.')); finish(true); }
    };
    let stop: (() => void) | undefined, dead = false;
    if (nav.simulate) {
      const cum = cumulative(route.points), total = cum.at(-1)!, v = Math.max(8, total / (route.timeMs / 1000)), step = Math.max(v * 3, total / 400); let along = 0;
      const tick = () => { onFix({ point: pointAt(route.points, cum, along), speedMs: v, accuracyM: 5, time: Date.now() }); along += step; if (along > total + step) clearInterval(h); };
      const h = setInterval(tick, 1000); tick(); stop = () => clearInterval(h);
    } else void platform.geo.watch(onFix, (c) => { setGps(c); }, { background: get().settings.background }).then((s) => { if (dead) s(); else stop = s; });
    return () => { dead = true; stop?.(); };
  }, [route?.id, route]);
  useEffect(() => {
    void platform.keepAwake(true); const free = () => setFollow(false); map?.on('dragstart', free);
    const back = platform.onResume((a) => { if (!a && !platform.geo.backgroundSupported && !nav.simulate) void platform.notify.show(tx('الملاحة متوقفة مؤقتًا', 'Navigation paused'), tx('افتح سين للمتابعة. المتصفح يوقف الموقع في الخلفية.', 'Open SEEN to continue. Browsers stop location in the background.')); });
    return () => { void platform.keepAwake(false); map?.off('dragstart', free); back(); };
  }, []);
  if (!route) return null;
  const over = n?.speedKmh != null && n.limitKmh != null && n.speedKmh > n.limitKmh + 3;
  return <>
    <div className="nav-top" role="status" aria-live="polite" data-testid="nav-top"><Sign i={n?.next ?? null} /><div className="dist">{n ? dist(n.toNextM) : tx('نحدد موقعك…', 'Locating…')}</div><div className="txt">{gps ? (gps === 'denied' ? tx('الموقع غير مسموح. فعّله من إعدادات المتصفح.', 'Location is blocked. Allow it in your settings.') : tx('إشارة الموقع ضعيفة.', 'Weak location signal.')) : <bdi>{n?.next?.text ?? ''}</bdi>}</div>{n?.after && n.next && n.next.distance < 400 && <div className="then">{tx('ثم', 'Then')}: <bdi>{n.after.text}</bdi></div>}</div>
    {n && <div className="speed">{n.speedKmh != null && <div className={`now ${over ? 'over' : ''}`}><b>{n.speedKmh}</b>{tx('كم/س', 'km/h')}</div>}{n.limitKmh != null && <div className="limit" role="img" aria-label={tx(`السرعة المحددة ${n.limitKmh}`, `Speed limit ${n.limitKmh}`)}>{n.limitKmh}</div>}</div>}
    {nav.simulate && <div className="sim">{tx('محاكاة', 'Simulation')}</div>}
    {off && <div className="nav-alert msg warn stack" role="alert"><strong>{off === 'busy' ? tx('نعيد الحساب بتفضيلاتك نفسها…', 'Rerouting with the same preferences…') : off === 'fail' ? tx('تعذر إيجاد مسار بديل ضمن قيودك.', 'No new route fits your rules.') : tx('خرجت عن المسار.', 'You left the route.')}</strong>{off !== 'busy' && <div className="btns"><button className="btn main" onClick={() => void reroute()}>{tx('أعد حساب المسار', 'Reroute')}</button><button className="btn" onClick={() => setOff('')}>{tx('أكمل كما هو', 'Keep this route')}</button></div>}</div>}
    <div className="nav-bot"><div className="eta">{n ? <><b>{clock(Date.now() + n.remainingMs)}</b><small>{dur(n.remainingMs)}، {dist(n.remainingM)}</small></> : <small>{dist(route.distance)}</small>}</div>
      {!follow && <button className="icon" onClick={() => setFollow(true)} aria-label={tx('تابع موقعي', 'Follow me')}><Navigation size={22} /></button>}
      <button className="icon" onClick={() => { setSettings({ voice: !st.voice }); platform.speech.stop(); }} aria-pressed={st.voice} aria-label={tx('الصوت', 'Voice')}>{st.voice ? <Volume2 size={22} /> : <VolumeX size={22} />}</button><Close onClick={() => finish(false)} /></div>
  </>;
}
