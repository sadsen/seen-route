import { createRoot } from 'react-dom/client';
import { getConfig } from './data/api.ts';
import { dropExpired, openLink, replan } from './data/actions.ts';
import { get, persistSession, profiles, reload, set, useStore, type Panel } from './data/store.ts';
import { restoreSession, startAutoSync } from './data/sync.ts';
import { initPlatform, platform } from './platform/index.ts';
import { App } from './ui/App.tsx';
import './styles.css';

const Root = () => <App key={useStore((s) => s.settings.lang)} />;
async function start() {
  await initPlatform();
  await reload().catch(() => set({ ready: true })); // private windows without IndexedDB still work, just without saving
  createRoot(document.getElementById('root')!).render(<Root />);
  dropExpired();
  const config = async () => { try { set({ config: await getConfig() }); if (!get().draftDirty) { const p = profiles(get()).find((x) => x.id === get().draft.id); if (p) set({ draft: structuredClone(p) }); } } catch { /* offline or server down: defaults stay in place */ } };
  await Promise.all([config(), restoreSession()]);
  startAutoSync(); addEventListener('online', () => { if (!get().config) void config(); });
  const q = new URLSearchParams(location.search), shared = [q.get('share_url'), q.get('share_text'), q.get('share_title')].filter(Boolean).join(' '), open = q.get('open');
  const link = shared.match(/(https?:|geo:)\S+/)?.[0] ?? shared;
  if (location.hash.length > 2) await openLink(location.href); else if (link) await openLink(link);
  else if (open === 'assistant' || open === 'saved') set({ panel: open as Panel, sheet: 'full' });
  else if (get().stops.length > 1) { set({ panel: 'route' }); if (!get().plan) void replan(); }
  if (location.search || location.hash) history.replaceState(null, '', '/');
  platform.onLink((u) => { void openLink(u); if (platform.kind === 'web') history.replaceState(null, '', '/'); });
  if (platform.kind === 'web') history.pushState(null, '');
  platform.onBack(() => { const s = get(); if (s.nav) { set({ nav: null }); return true; } if (s.panel !== 'home') { set({ panel: s.panel === 'analysis' || s.panel === 'along' ? 'route' : 'home', picked: null, draw: null }); return true; } return false; });
  platform.onResume((a) => { if (!a) void persistSession(true); });
  if (platform.kind === 'web' && import.meta.env.PROD && 'serviceWorker' in navigator) void navigator.serviceWorker.register('/sw.js');
}
void start();
