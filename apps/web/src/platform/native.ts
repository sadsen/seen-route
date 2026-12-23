import { App } from '@capacitor/app';
import { Capacitor, registerPlugin } from '@capacitor/core';
import { Geolocation, type Position } from '@capacitor/geolocation';
import { LocalNotifications } from '@capacitor/local-notifications';
import { Preferences } from '@capacitor/preferences';
import { Share } from '@capacitor/share';
import { SpeechRecognition } from '@capacitor-community/speech-recognition';
import { KeepAwake } from '@capacitor-community/keep-awake';
import { TextToSpeech } from '@capacitor-community/text-to-speech';
import type { BackgroundGeolocationPlugin } from '@capacitor-community/background-geolocation';
import type { Fix, Platform } from './types.ts';
import { web } from './web.ts';

const Background = registerPlugin<BackgroundGeolocationPlugin>('BackgroundGeolocation');
const toFix = (p: Position): Fix => ({ point: [p.coords.longitude, p.coords.latitude], accuracyM: p.coords.accuracy, speedMs: p.coords.speed, heading: p.coords.heading != null && p.coords.heading >= 0 ? p.coords.heading : null, time: p.timestamp });

/** Device features of the iOS/Android shells. Written against the plugin APIs; must be verified on real devices (see docs/NATIVE.md). */
export const native: Platform = {
  ...web,
  kind: Capacitor.getPlatform() as 'ios' | 'android',
  apiBase: import.meta.env.VITE_API_BASE ?? '',
  geo: {
    backgroundSupported: true,
    async permission() { const p = await Geolocation.checkPermissions(); return p.location === 'granted' ? 'granted' : p.location === 'denied' ? 'denied' : 'prompt'; },
    async current() { await Geolocation.requestPermissions(); return toFix(await Geolocation.getCurrentPosition({ enableHighAccuracy: true, timeout: 12000 })); },
    async watch(cb, err, { background }) {
      if (background) {
        const id = await Background.addWatcher({ requestPermissions: true, stale: false, distanceFilter: 5, backgroundTitle: 'سين | المسار', backgroundMessage: 'الملاحة تعمل الآن' }, (l, e) => {
          if (e) return err(e.code === 'NOT_AUTHORIZED' ? 'denied' : 'unavailable');
          if (l) cb({ point: [l.longitude, l.latitude], accuracyM: l.accuracy, speedMs: l.speed, heading: l.bearing, time: l.time ?? Date.now() });
        });
        return () => void Background.removeWatcher({ id });
      }
      const id = await Geolocation.watchPosition({ enableHighAccuracy: true, timeout: 20000 }, (p, e) => (p ? cb(toFix(p)) : e && err('unavailable')));
      return () => void Geolocation.clearWatch({ id });
    },
  },
  kv: { get: async (key) => (await Preferences.get({ key })).value, set: (key, value) => Preferences.set({ key, value }), remove: (key) => Preferences.remove({ key }) },
  speech: {
    async available(lang) { const { languages } = await TextToSpeech.getSupportedLanguages(); return languages.some((l) => l.toLowerCase().startsWith(lang.slice(0, 2))); },
    speak: (text, lang) => TextToSpeech.speak({ text, lang, category: 'playback' }),
    stop: () => void TextToSpeech.stop(),
  },
  listen: {
    supported: true,
    async start(lang) {
      if (!(await SpeechRecognition.available()).available || (await SpeechRecognition.requestPermissions()).speechRecognition !== 'granted') throw new Error('unavailable');
      return (await SpeechRecognition.start({ language: lang, maxResults: 1, partialResults: false, popup: false })).matches?.[0] ?? '';
    },
  },
  async share(d) { await Share.share({ title: d.title, text: d.text, url: d.url }); return 'shared'; },
  notify: {
    request: async () => (await LocalNotifications.requestPermissions()).display === 'granted',
    async show(title, body) { await LocalNotifications.schedule({ notifications: [{ id: Date.now() % 2 ** 31, title, body }] }); },
  },
  keepAwake: (on) => (on ? KeepAwake.keepAwake() : KeepAwake.allowSleep()),
  onResume(cb) { const h = App.addListener('appStateChange', (s) => cb(s.isActive)); return () => void h.then((x) => x.remove()); },
  onLink(cb) { void App.getLaunchUrl().then((u) => u?.url && cb(u.url)); const h = App.addListener('appUrlOpen', (e) => cb(e.url)); return () => void h.then((x) => x.remove()); },
  onBack(cb) { const h = App.addListener('backButton', () => { if (!cb()) void App.minimizeApp(); }); return () => void h.then((x) => x.remove()); },
};
