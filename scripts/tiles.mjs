// Minimal static server with HTTP Range support for data/tiles (development and tests; production uses R2 or nginx).
import { createReadStream, statSync } from 'node:fs';
import { createServer } from 'node:http';
const dir = new URL('../data/tiles/', import.meta.url), port = Number(process.env.TILES_PORT ?? 8993);
createServer((q, r) => {
  const name = decodeURIComponent(new URL(q.url, 'http://x').pathname.slice(1));
  if (!/^[a-z0-9-]+\.(pmtiles|json)$/.test(name)) return r.writeHead(404).end();
  let st; try { st = statSync(new URL(name, dir)); } catch { return r.writeHead(404).end(); }
  const m = /^bytes=(\d+)-(\d*)$/.exec(q.headers.range ?? ''), a = m ? Number(m[1]) : 0, b = m?.[2] ? Math.min(Number(m[2]), st.size - 1) : st.size - 1;
  if (a > b) return r.writeHead(416, { 'content-range': `bytes */${st.size}` }).end();
  r.writeHead(m ? 206 : 200, { 'accept-ranges': 'bytes', 'content-length': b - a + 1, etag: `"${st.size}-${Math.round(st.mtimeMs)}"`, ...(m ? { 'content-range': `bytes ${a}-${b}/${st.size}` } : {}) });
  createReadStream(new URL(name, dir), { start: a, end: b }).pipe(r);
}).listen(port, '127.0.0.1', () => console.log(`tiles on :${port}`));
