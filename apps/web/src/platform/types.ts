import type { Fix, LngLat } from '@seen/core';

/** Everything the app needs from the device. Web and native (Capacitor) implement the same contract; the UI never imports a plugin. */
export interface Platform {
  kind: 'web' | 'ios' | 'android';
  apiBase: string; // '' on the web, absolute origin in native shells
  geo: {
    permission(): Promise<'granted' | 'denied' | 'prompt'>;
    current(): Promise<Fix>;
    /** background=true keeps running with the screen off, native only. Returns stop(). */
    watch(cb: (f: Fix) => void, err: (code: 'denied' | 'unavailable') => void, opts: { background: boolean }): Promise<() => void>;
    backgroundSupported: boolean;
  };
  kv: { get(k: string): Promise<string | null>; set(k: string, v: string): Promise<void>; remove(k: string): Promise<void> }; // small secrets/settings
  speech: { available(lang: string): Promise<boolean>; speak(text: string, lang: string): Promise<void>; stop(): void };
  listen: { supported: boolean; start(lang: string): Promise<string> };
  share: (d: { title: string; text?: string; url: string }) => Promise<'shared' | 'copied'>;
  notify: { request(): Promise<boolean>; show(title: string, body: string): Promise<void> };
  keepAwake: (on: boolean) => Promise<void>;
  onResume: (cb: (active: boolean) => void) => () => void;
  onLink: (cb: (url: string) => void) => () => void;
  onBack: (cb: () => boolean) => () => void; // return true when handled
}
export type { Fix, LngLat };
