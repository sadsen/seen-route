import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
const T = { html: 'text/html', js: 'text/javascript', css: 'text/css', woff2: 'font/woff2' };
// what a strict host allows: the page's own files, blob workers, data and blob images, nothing else
const CSP = "default-src 'none'; script-src http://127.0.0.1:8791 'unsafe-inline' blob:; worker-src blob:; style-src http://127.0.0.1:8791 'unsafe-inline'; font-src http://127.0.0.1:8791 data:; img-src data: blob:; connect-src http://127.0.0.1:8791 blob: data:";
createServer((q, r) => {
  const p = new URL(q.url, 'http://x').pathname;
  if (p === '/frame' || p === '/opaque') { r.setHeader('content-type', 'text/html'); return r.end(`<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><body style="margin:0"><iframe src="/index.html" sandbox="allow-scripts allow-forms${p === '/frame' ? ' allow-same-origin' : ''}" style="border:0;display:block;width:100vw;height:100vh"></iframe>`); }
  try { const b = readFileSync(new URL(`../../apps/web/dist-trial${p}`, import.meta.url)); r.setHeader('content-type', T[p.split('.').pop()] ?? 'application/octet-stream'); r.setHeader('access-control-allow-origin', '*'); r.setHeader('content-security-policy', CSP); r.end(b); } catch { r.statusCode = 404; r.end(); }
}).listen(8791);
