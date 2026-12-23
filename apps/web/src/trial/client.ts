import type { Source } from 'pmtiles';
import { setWorkerUrl } from 'maplibre-gl';
import mapWorker from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';
import workerUrl from './worker.ts?worker&url';

type Saver = { save(f: { filename: string; data: Blob }): Promise<unknown> };
/** Files leave the page only through the host's own save prompt. Null: the host offers none. */
export const saver = async (): Promise<Saver | null> => (await (globalThis as { claude?: { use(n: string): Promise<unknown> } }).claude?.use('downloads').catch(() => null)) as Saver | null ?? null;
/** Loads the Riyadh files shipped beside the page, starts the on-device engine and answers api() calls. */
type Reply = { ok: boolean; value?: unknown; status?: number; code?: string; message?: string };
const waiting = new Map<number, (r: Reply) => void>(); let worker: Worker, n = 0;
export let basemap: Source;
const file = (name: string) => new URL(`data/${name}`, document.baseURI).href;
const SIZES = JSON.parse(import.meta.env.VITE_TRIAL_SIZES ?? '{}') as Record<string, number>;

async function read(name: string, progress: (bytes: number) => void): Promise<ArrayBuffer> {
  const r = await fetch(file(name)); if (!r.ok || !r.body) throw new Error(`${name}: ${r.status}`);
  const parts: Uint8Array<ArrayBuffer>[] = [], rd = r.body.getReader();
  for (;;) { const { done, value } = await rd.read(); if (done) break; parts.push(value as Uint8Array<ArrayBuffer>); progress(value.length); }
  const list = JSON.parse(await new Blob(parts).text()) as string[], out = list.map((x) => { const t = atob(x), b = new Uint8Array(t.length); for (let i = 0; i < t.length; i++) b[i] = t.charCodeAt(i); return b; });
  return new Blob(out).arrayBuffer();
}
const unzip = async (b: ArrayBuffer) => { const h = new Uint8Array(b, 0, 2); return h[0] === 31 && h[1] === 139 ? new Response(new Blob([b]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer() : b; };
/** Worker code goes through a blob: URL, which also works in a frame that has no origin of its own. */
export const blobUrl = async (url: string) => URL.createObjectURL(new Blob([await (await fetch(new URL(url, document.baseURI))).text()], { type: 'text/javascript' }));
const send = (m: object, move: Transferable[] = []) => new Promise<Reply>((ok) => { const id = ++n; waiting.set(id, ok); worker.postMessage({ id, ...m }, move); });
export const localApi = (method: string, path: string, body?: unknown) => send({ method, path, body });

export async function startTrial(progress: (share: number) => void) {
  const total = Object.values(SIZES).reduce((a, b) => a + b, 0) || 1; let got = 0;
  const up = (b: number) => progress(Math.min(1, (got += b) / total));
  const [roads, places, nodes, map] = await Promise.all(['roads.json', 'places.json', 'nodes.json', 'map.json'].map((f) => read(f, up)));
  // MapLibre asks for a module worker, or wraps the address when the frame has no origin; both fail there. A classic worker from blob: works everywhere.
  const Base = globalThis.Worker, mapUrl = await blobUrl(mapWorker); setWorkerUrl(mapUrl);
  globalThis.Worker = class extends Base { constructor() { super(mapUrl); } } as typeof Worker;
  basemap = { getKey: () => 'trial', getBytes: async (o, l) => ({ data: map!.slice(o, o + l) }) };
  worker = new Base(await blobUrl(workerUrl));
  worker.onmessage = (m: MessageEvent<Reply & { id: number }>) => { waiting.get(m.data.id)?.(m.data); waiting.delete(m.data.id); };
  const dead = new Promise<never>((_, no) => { worker.onerror = (e) => { e.preventDefault(); no(new Error(e.message || 'worker failed')); }; });
  const r = await unzip(roads!), text = async (b: ArrayBuffer) => new TextDecoder().decode(await unzip(b));
  const x = await Promise.race([send({ init: { roads: r, places: await text(places!), nodes: await text(nodes!) } }, [r]), dead]);
  if (!x.ok) throw new Error(x.message);
}
