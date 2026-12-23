import type { Source } from 'pmtiles';
/** Stands in for client.ts in the normal build, so the server version ships no trial code. vite.trial.config.ts swaps it. */
export const basemap = null as unknown as Source;
export const saver = async (): Promise<{ save(f: { filename: string; data: Blob }): Promise<unknown> } | null> => null;
export const localApi = async (_method: string, _path: string, _body?: unknown): Promise<{ ok: boolean; value?: unknown; status?: number; code?: string; message?: string }> => ({ ok: false });
export const startTrial = async (_progress: (share: number) => void): Promise<void> => {};
