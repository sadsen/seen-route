import { addProtocol } from 'maplibre-gl';
import { PMTiles } from 'pmtiles';
import { bboxOf, type LngLat } from '@seen/core';
import * as db from '../data/db.ts';
import { platform } from '../platform/index.ts';
import { basemap } from '../trial/none.ts';
import { TRIAL } from '../trial/flag.ts';

let archive: PMTiles | null = null;
export function setArchive(url: string) { if (TRIAL) { archive ??= new PMTiles(basemap); return; } const full = url.startsWith('/') ? new URL(platform.apiBase + url, location.href).href : url; if (archive?.source.getKey() !== full) archive = new PMTiles(full); }
const empty = new ArrayBuffer(0);
/** seen://z/x/y : downloaded areas first, then the server (HTTP range requests on one PMTiles file). */
export function registerTiles() {
  addProtocol('seen', async (req) => {
    const key = req.url.slice('seen://'.length), [z, x, y] = key.split('/').map(Number) as [number, number, number];
    const local = await db.getTile(key).catch(() => undefined);
    if (local) return { data: local };
    if (!archive || !navigator.onLine) return { data: empty };
    const t = await archive.getZxy(z, x, y);
    return { data: t?.data ?? empty };
  });
}
export function tilesFor(b: [number, number, number, number], maxZoom = 14): string[] {
  const out: string[] = [];
  const lat = (v: number, n: number) => Math.floor(((1 - Math.asinh(Math.tan((v * Math.PI) / 180)) / Math.PI) / 2) * n);
  for (let z = 0; z <= maxZoom; z++) { const n = 2 ** z; for (let x = Math.floor(((b[0] + 180) / 360) * n); x <= Math.floor(((b[2] + 180) / 360) * n); x++) for (let y = lat(b[3], n); y <= lat(b[1], n); y++) out.push(`${z}/${x}/${y}`); }
  return out;
}
/** A long download on a moving phone will meet a dropped request; try three times before giving up. */
async function tile(z: number, x: number, y: number, signal: AbortSignal) {
  for (let i = 0; ; i++) try { return await archive!.getZxy(z, x, y, signal); } catch (e) { if (signal.aborted || i === 2) throw e; await new Promise((r) => setTimeout(r, 400 * (i + 1))); }
}
export const MAX_OFFLINE_TILES = 6000;
export async function downloadArea(b: [number, number, number, number], progress: (done: number, total: number) => void, signal: AbortSignal): Promise<{ tiles: number; bytes: number }> {
  if (!archive) throw new Error('no archive');
  const keys = tilesFor(b);
  if (keys.length > MAX_OFFLINE_TILES) throw new Error('too_big');
  let done = 0, bytes = 0;
  for (let i = 0; i < keys.length; i += 24) {
    signal.throwIfAborted();
    const got = await Promise.all(keys.slice(i, i + 24).map(async (k) => { const [z, x, y] = k.split('/').map(Number) as [number, number, number]; const t = await tile(z, x, y, signal); return [k, t?.data ?? empty] as [string, ArrayBuffer]; }));
    await db.putTiles(got);
    done += got.length; bytes += got.reduce((n, g) => n + g[1].byteLength, 0);
    progress(done, keys.length);
  }
  return { tiles: keys.length, bytes };
}
export const boxAround = (pts: LngLat[], pad = 0.02): [number, number, number, number] => { const b = bboxOf(pts); return [b[0] - pad, b[1] - pad, b[2] + pad, b[3] + pad]; };
