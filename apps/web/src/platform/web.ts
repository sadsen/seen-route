import { BOXED } from '../trial/flag.ts';
import type { Fix, Platform } from './types.ts';

const toFix = (p: GeolocationPosition): Fix => ({ point: [p.coords.longitude, p.coords.latitude], accuracyM: p.coords.accuracy, speedMs: p.coords.speed, heading: Number.isNaN(p.coords.heading) ? null : p.coords.heading, time: p.timestamp });
let lock: WakeLockSentinel | null = null, wantLock = false;
const relock = async () => { if (wantLock && document.visibilityState === 'visible') try { lock = await navigator.wakeLock.request('screen'); } catch { lock = null; } };

type Rec = { lang: string; interimResults: boolean; onresult: (e: { results: { 0: { transcript: string } }[] }) => void; onerror: (e: { error: string }) => void; onend: () => void; start(): void };
const Recognition = (globalThis as Record<string, unknown>).SpeechRecognition ?? (globalThis as Record<string, unknown>).webkitSpeechRecognition;

const memory = new Map<string, string>(); // storage is blocked in some frames and private windows: values then last until the page closes

export const web: Platform = {
  kind: 'web', apiBase: '',
  geo: {
    backgroundSupported: false,
    async permission() { try { return (await navigator.permissions.query({ name: 'geolocation' })).state as 'granted'; } catch { return 'prompt'; } },
    current: () => new Promise((ok, no) => navigator.geolocation.getCurrentPosition((p) => ok(toFix(p)), no, { enableHighAccuracy: true, timeout: 12000, maximumAge: 5000 })),
    async watch(cb, err) {
      const id = navigator.geolocation.watchPosition((p) => cb(toFix(p)), (e) => err(e.code === 1 ? 'denied' : 'unavailable'), { enableHighAccuracy: true, maximumAge: 1000, timeout: 20000 });
      return () => navigator.geolocation.clearWatch(id);
    },
  },
  kv: { get: async (k) => { try { return localStorage.getItem(k); } catch { return memory.get(k) ?? null; } }, set: async (k, v) => { try { localStorage.setItem(k, v); } catch { memory.set(k, v); } }, remove: async (k) => { try { localStorage.removeItem(k); } catch { memory.delete(k); } } },
  speech: {
    async available(lang) {
      if (!('speechSynthesis' in window)) return false;
      let v = speechSynthesis.getVoices();
      if (!v.length) { await new Promise((r) => { speechSynthesis.addEventListener('voiceschanged', r, { once: true }); setTimeout(r, 800); }); v = speechSynthesis.getVoices(); }
      return v.some((x) => x.lang.toLowerCase().startsWith(lang.slice(0, 2)));
    },
    async speak(text, lang) {
      if (!('speechSynthesis' in window)) return;
      const u = new SpeechSynthesisUtterance(text);
      u.lang = lang;
      const v = speechSynthesis.getVoices().find((x) => x.lang === lang) ?? speechSynthesis.getVoices().find((x) => x.lang.startsWith(lang.slice(0, 2)));
      if (v) u.voice = v;
      speechSynthesis.speak(u);
    },
    stop() { if ('speechSynthesis' in window) speechSynthesis.cancel(); },
  },
  listen: {
    supported: !!Recognition && import.meta.env.VITE_TRIAL !== '1',
    start: (lang) => new Promise((ok, no) => { const r = new (Recognition as new () => Rec)(); r.lang = lang; r.interimResults = false; let text = ''; r.onresult = (e) => { text = e.results[0]![0].transcript; }; r.onerror = (e) => no(new Error(e.error)); r.onend = () => ok(text); r.start(); }),
  },
  async share(d) {
    if (navigator.share) try { await navigator.share(d); return 'shared'; } catch (e) { if ((e as Error).name === 'AbortError') return 'shared'; }
    await navigator.clipboard.writeText(d.url);
    return 'copied';
  },
  notify: {
    request: async () => 'Notification' in window && (await Notification.requestPermission()) === 'granted',
    async show(title, body) { if ('Notification' in window && Notification.permission === 'granted') { const r = await navigator.serviceWorker?.getRegistration(); if (r) await r.showNotification(title, { body, icon: '/icons/icon-192.png' }); } },
  },
  async keepAwake(on) { if (BOXED) return; wantLock = on; if (on) await relock(); else { await lock?.release().catch(() => {}); lock = null; } },
  onResume(cb) { const h = () => { void relock(); cb(document.visibilityState === 'visible'); }; document.addEventListener('visibilitychange', h); return () => document.removeEventListener('visibilitychange', h); },
  onLink(cb) { const h = () => { if (location.hash.length > 2) cb(location.href); }; addEventListener('hashchange', h); return () => removeEventListener('hashchange', h); },
  onBack(cb) { const h = () => { if (cb()) history.pushState(null, ''); }; addEventListener('popstate', h); return () => removeEventListener('popstate', h); },
};
