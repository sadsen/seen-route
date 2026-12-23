import { Bookmark, Bot, Box, Compass, Ellipsis, Layers, LocateFixed, Minus, Plus, Search, SlidersHorizontal, WifiOff } from 'lucide-react';
import { useEffect, useRef, type CSSProperties, type JSX } from 'react';
import { myLocation } from '../data/actions.ts';
import { get, set, setSettings, tx, useStore, type Panel } from '../data/store.ts';
import MapView, { fly, map } from '../map/MapView.tsx';
import { Analysis, GoBar, RoutePanel } from './route.tsx';
import { AlongPanel, AssistantPanel, DrawPanel, EntrancePanel, ExclusionsPanel, HomePanel, LoopPanel, MorePanel, PointPanel, PrefsPanel, ProfilesPanel, RatePanel, ReportPanel, SavedPanel, TripsPanel, VehiclesPanel } from './panels.tsx';
import { AboutPanel, AccountPanel, LayersPanel, OfflinePanel, SettingsPanel } from './system.tsx';
import { BOXED } from '../trial/flag.ts';
import { NavOverlay } from './nav.tsx';

const PANELS: Record<Panel, () => JSX.Element> = { home: HomePanel, route: RoutePanel, analysis: Analysis, prefs: PrefsPanel, saved: SavedPanel, assistant: AssistantPanel, more: MorePanel, point: PointPanel, draw: DrawPanel, exclusions: ExclusionsPanel, vehicles: VehiclesPanel, profiles: ProfilesPanel, trips: TripsPanel, along: AlongPanel, loop: LoopPanel, settings: SettingsPanel, offline: OfflinePanel, account: AccountPanel, layers: LayersPanel, report: ReportPanel, rate: RatePanel, entrance: EntrancePanel, about: AboutPanel };
const H = { peek: '148px', half: '52dvh', full: 'calc(100dvh - 12px - var(--safe-t))' };

export function App() {
  const panel = useStore((s) => s.panel), sheet = useStore((s) => s.sheet), pickFor = useStore((s) => s.pickFor), lang = useStore((s) => s.settings.lang), theme = useStore((s) => s.settings.theme), nav = useStore((s) => s.nav), online = useStore((s) => s.online), toast = useStore((s) => s.toast), ready = useStore((s) => s.ready), threeD = useStore((s) => s.settings.threeD), hasPlan = useStore((s) => !!s.plan || s.stops.length > 0);
  const P = PANELS[panel], body = useRef<HTMLDivElement>(null), drag = useRef<{ y: number; t: number } | null>(null);
  useEffect(() => { document.documentElement.lang = lang; document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr'; document.title = tx('سين | المسار — SEEN Route', 'SEEN Route — سين المسار'); }, [lang]);
  useEffect(() => { const q = matchMedia('(prefers-color-scheme: dark)'), f = () => { document.documentElement.dataset.theme = theme === 'auto' ? (q.matches ? 'dark' : 'light') : theme; }; f(); q.addEventListener('change', f); return () => q.removeEventListener('change', f); }, [theme]);
  useEffect(() => { body.current?.querySelector('.sheet-body')?.scrollTo(0, 0); }, [panel]);
  if (!ready) return null;
  const tabs: [Panel, typeof Search, string, Panel[]][] = [['home', Search, tx('الخريطة', 'Map'), ['home', 'route', 'point', 'analysis', 'along', 'loop', 'entrance', 'report', 'rate']], ['prefs', SlidersHorizontal, tx('التفضيلات', 'Preferences'), ['prefs']], ['assistant', Bot, tx('المساعد', 'Assistant'), ['assistant']], ['saved', Bookmark, tx('المحفوظات', 'Saved'), ['saved']], ['more', Ellipsis, tx('المزيد', 'More'), ['more', 'vehicles', 'profiles', 'exclusions', 'draw', 'trips', 'offline', 'layers', 'account', 'settings', 'about']]];
  const step = (d: 1 | -1) => { const o = ['peek', 'half', 'full'] as const; set({ sheet: o[Math.max(0, Math.min(2, o.indexOf(get().sheet) + d))]! }); };
  return <div className={`app ${nav ? 'nav' : sheet}`} style={{ '--h': nav ? '0px' : H[sheet] } as CSSProperties}>
    <MapView />
    {!online && !nav && <div className="offline" role="status"><WifiOff size={16} style={{ verticalAlign: 'middle' }} /> {tx('دون اتصال: المحفوظ يعمل، والحساب الجديد لا', 'Offline: saved items work, new routes do not')}</div>}
    <div className="ctl">
      {!BOXED && <button onClick={() => void myLocation().then((p) => p && fly(p, 16))} aria-label={tx('حدد موقعي', 'My location')}><LocateFixed size={22} /></button>}
      <div className="ctl-group"><button onClick={() => map?.zoomIn()} aria-label={tx('تكبير', 'Zoom in')}><Plus size={20} /></button><button onClick={() => map?.zoomOut()} aria-label={tx('تصغير', 'Zoom out')}><Minus size={20} /></button></div>
      <button onClick={() => map?.easeTo({ bearing: 0, pitch: 0 })} aria-label={tx('اتجه للشمال', 'North up')}><Compass size={22} className="needle" /></button>
      {!nav && <><button aria-pressed={threeD} onClick={() => setSettings({ threeD: !threeD })} aria-label={tx('ثلاثي الأبعاد', '3D')}><Box size={21} /></button><button onClick={() => set({ panel: 'layers', sheet: 'half' })} aria-label={tx('الطبقات', 'Layers')}><Layers size={21} /></button></>}
    </div>
    {nav ? <NavOverlay /> : <section className={`sheet ${sheet}`} ref={body} aria-label={tx('لوحة التحكم', 'Panel')}>
      <button className="grab" aria-label={sheet === 'full' ? tx('صغّر اللوحة', 'Shrink panel') : tx('كبّر اللوحة', 'Expand panel')} onPointerDown={(e) => { drag.current = { y: e.clientY, t: Date.now() }; e.currentTarget.setPointerCapture(e.pointerId); }} onPointerUp={(e) => { const d = drag.current; drag.current = null; if (!d) return; const dy = e.clientY - d.y; if (Math.abs(dy) > 24) step(dy < 0 ? 1 : -1); else step(sheet === 'full' ? -1 : 1); }} onKeyDown={(e) => { if (e.key === 'ArrowUp' || e.key === 'Enter') step(1); if (e.key === 'ArrowDown') step(-1); }} />
      <P />{panel === 'route' && <GoBar />}
      <nav className="tabs" aria-label={tx('الأقسام', 'Sections')}>{tabs.map(([p, I, t, own]) => <button key={p} aria-current={own.includes(panel) ? 'page' : undefined} onClick={() => set({ panel: p === 'home' && !own.includes(panel) && hasPlan ? 'route' : p, sheet: p === 'home' ? 'half' : 'full', draw: null, pickFor: null })}><I size={21} />{t}</button>)}</nav>
    </section>}
    {pickFor !== null && !nav && <div className="toast" role="status"><span>{pickFor === 'start' ? tx('اضغط على الخريطة عند نقطة الانطلاق', 'Tap the map at your start') : pickFor === 'end' ? tx('اضغط على الخريطة عند الوجهة', 'Tap the map at your destination') : tx('اضغط على الخريطة عند المحطة', 'Tap the map at the stop')}</span><button onClick={() => set({ pickFor: null, sheet: 'half' })}>{tx('إلغاء', 'Cancel')}</button></div>}
    {toast && pickFor === null && <div className={`toast ${toast.tone}`} role={toast.tone === 'bad' ? 'alert' : 'status'}><span>{toast.text}</span>{toast.action && <button onClick={() => { toast.action!.run(); set((s) => (s.toast === toast ? { toast: null } : {})); }}>{toast.action.label}</button>}</div>}
  </div>;
}
