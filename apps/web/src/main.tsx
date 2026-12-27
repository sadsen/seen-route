import { createRoot } from 'react-dom/client';
import { getConfig } from './data/api.ts';
import { dropExpired, initLocation, openLink, replan } from './data/actions.ts';
import { get, persistSession, profiles, reload, set, useStore, type Panel } from './data/store.ts';
import { restoreSession, startAutoSync } from './data/sync.ts';
import { initPlatform, platform } from './platform/index.ts';
import { App } from './ui/App.tsx';
import { fly } from './map/MapView.tsx';
import { startTrial } from './trial/none.ts';
import { BOXED, TRIAL } from './trial/flag.ts';
import './styles.css';

const Root = () => <App key={useStore((s) => s.settings.lang)} />;
async function start() {
  await initPlatform();
  if (TRIAL) {
    const bar = document.getElementById('load') as HTMLProgressElement, say = document.getElementById('load-text')!;
    try { await startTrial((x) => { bar.value = x; say.textContent = x < 1 ? `تحميل خريطة الرياض وشبكة طرقها: ${Math.round(x * 100)}%` : 'تجهيز محرك المسارات…'; }); }
    catch (e) { say.textContent = `تعذر تشغيل التجربة في هذا المتصفح (${(e as Error).message}). أعد فتح الصفحة أو جرّب متصفحًا آخر.`; bar.remove(); return; }
  }
  await reload().catch(() => set({ ready: true })); // private windows without IndexedDB still work, just without saving
  createRoot(document.getElementById('root')!).render(<Root />);
  dropExpired(); void initLocation().then(() => { const s = get(); if (s.me && !s.stops.length && !s.nav) fly(s.me.point, 13); });
  const config = async () => { try { const c = await getConfig(); set({ config: BOXED ? { ...c, maps: c.maps.filter((m) => m.kind === 'vector') } : c }); // a framed page may not load imagery
     if (!get().draftDirty) { const p = profiles(get()).find((x) => x.id === get().draft.id); if (p) set({ draft: structuredClone(p) }); } } catch { /* offline or server down: defaults stay in place */ } };
  await Promise.all([config(), restoreSession()]);
  startAutoSync(); addEventListener('online', () => { if (!get().config) void config(); });
  const q = new URLSearchParams(location.search), shared = [q.get('share_url'), q.get('share_text'), q.get('share_title')].filter(Boolean).join(' '), open = q.get('open');
  const link = shared.match(/(https?:|geo:)\S+/)?.[0] ?? shared;
  if (TRIAL) { if (get().stops.length > 1) { set({ panel: 'route' }); if (!get().plan || get().stale) void replan(); } }
  else if (location.hash.length > 2) await openLink(location.href); else if (link) await openLink(link);
  else if (open === 'assistant' || open === 'saved') set({ panel: open as Panel, sheet: 'full' });
  else if (get().stops.length > 1) { set({ panel: 'route' }); if (!get().plan || get().stale) void replan(); }
  if (!TRIAL && (location.search || location.hash)) history.replaceState(null, '', '/');
  if (!TRIAL) platform.onLink((u) => { void openLink(u); if (platform.kind === 'web') history.replaceState(null, '', '/'); });
  if (platform.kind === 'web') history.pushState(null, '');
  platform.onBack(() => { const s = get(); if (s.nav) { set({ nav: null }); return true; } if (s.panel !== 'home') { set({ panel: s.panel === 'analysis' || s.panel === 'along' ? 'route' : 'home', picked: null, draw: null }); return true; } return false; });
  platform.onResume((a) => { if (!a) void persistSession(true); });
  if (!TRIAL && platform.kind === 'web' && import.meta.env.PROD && 'serviceWorker' in navigator) void navigator.serviceWorker.register('/sw.js');
}
void start();
