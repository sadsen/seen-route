import type { Platform } from './types.ts';
import { web } from './web.ts';
export type * from './types.ts';

export let platform: Platform = web;
/** Native code is a separate chunk that browsers never download. */
export async function initPlatform() {
  const cap = (globalThis as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor;
  if (cap?.isNativePlatform?.()) platform = (await import('./native.ts')).native;
}
