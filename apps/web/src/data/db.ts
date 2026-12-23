/** Thin IndexedDB layer: `items` (user records), `tiles` (offline map), `blobs` (photos). Everything stays on the device. */
const NAME = 'seen-route', VERSION = 1;
let open: Promise<IDBDatabase> | null = null;
function db(): Promise<IDBDatabase> {
  return (open ??= new Promise((ok, no) => {
    const r = indexedDB.open(NAME, VERSION);
    r.onupgradeneeded = () => { r.result.createObjectStore('items', { keyPath: ['kind', 'id'] }); r.result.createObjectStore('tiles'); r.result.createObjectStore('blobs'); };
    r.onsuccess = () => { r.result.onversionchange = () => { r.result.close(); open = null; }; ok(r.result); };
    r.onerror = () => { open = null; no(r.error); };
  }));
}
type Store = 'items' | 'tiles' | 'blobs';
async function run<T>(store: Store, mode: IDBTransactionMode, f: (s: IDBObjectStore) => IDBRequest<T> | void): Promise<T> {
  const d = await db();
  return new Promise((ok, no) => { const t = d.transaction(store, mode), r = f(t.objectStore(store)); t.oncomplete = () => ok(r ? r.result : (undefined as T)); t.onerror = () => no(t.error); t.onabort = () => no(t.error); });
}
export interface Item<T = unknown> { kind: string; id: string; data: T | null; updatedAt: number; deleted?: boolean; dirty?: boolean }
export const allItems = () => run<Item[]>('items', 'readonly', (s) => s.getAll() as IDBRequest<Item[]>);
export const putItem = (i: Item) => run('items', 'readwrite', (s) => void s.put(i));
export const putItems = (l: Item[]) => run('items', 'readwrite', (s) => l.forEach((i) => s.put(i)));
export const dropItem = (kind: string, id: string) => run('items', 'readwrite', (s) => void s.delete([kind, id]));
export const getTile = (k: string) => run<ArrayBuffer | undefined>('tiles', 'readonly', (s) => s.get(k) as IDBRequest<ArrayBuffer | undefined>);
export const putTiles = (l: [string, ArrayBuffer][]) => run('tiles', 'readwrite', (s) => l.forEach(([k, v]) => s.put(v, k)));
export const clearTiles = () => run('tiles', 'readwrite', (s) => void s.clear());
export const tileKeys = () => run<IDBValidKey[]>('tiles', 'readonly', (s) => s.getAllKeys());
export const deleteTiles = (keys: string[]) => run('tiles', 'readwrite', (s) => keys.forEach((k) => s.delete(k)));
export const getBlob = (k: string) => run<Blob | undefined>('blobs', 'readonly', (s) => s.get(k) as IDBRequest<Blob | undefined>);
export const putBlob = (k: string, b: Blob) => run('blobs', 'readwrite', (s) => void s.put(b, k));
export const dropBlob = (k: string) => run('blobs', 'readwrite', (s) => void s.delete(k));
export const allBlobs = async (): Promise<[string, Blob][]> => { const k = (await run<IDBValidKey[]>('blobs', 'readonly', (s) => s.getAllKeys())) as string[]; return Promise.all(k.map(async (x) => [x, (await getBlob(x))!] as [string, Blob])); };
export async function wipe(): Promise<void> {
  for (const s of ['items', 'tiles', 'blobs'] as const) await run(s, 'readwrite', (x) => void x.clear());
}
