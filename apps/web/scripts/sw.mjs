// Generates dist/sw.js: precaches the built shell, serves it offline, never touches API answers.
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
const dist = new URL('../dist/', import.meta.url).pathname;
const walk = (d) => readdirSync(d).flatMap((f) => { const p = join(d, f); return statSync(p).isDirectory() ? walk(p) : [p]; });
const files = walk(dist).map((p) => '/' + relative(dist, p)).filter((f) => !/^\/(sw\.js|_headers|admin\.html)$|\/admin-|\/native-|\.map$|splash/.test(f)).sort();
const list = files.map((f) => (f === '/index.html' ? '/' : f)), rev = createHash('sha256');
for (const f of files) rev.update(f).update(readFileSync(join(dist, f)));
writeFileSync(join(dist, 'sw.js'), `const V = 'seen-${rev.digest('hex').slice(0, 12)}', SHELL = ${JSON.stringify(list)};
self.addEventListener('install', (e) => e.waitUntil(caches.open(V).then((c) => c.addAll(SHELL.map((u) => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting())));
self.addEventListener('activate', (e) => e.waitUntil(caches.keys().then((k) => Promise.all(k.filter((x) => x.startsWith('seen-') && x !== V).map((x) => caches.delete(x)))).then(() => self.clients.claim())));
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin || u.pathname.startsWith('/api/') || u.pathname.startsWith('/tiles/') || u.pathname.startsWith('/admin')) return;
  if (e.request.mode === 'navigate') return e.respondWith(fetch(e.request).catch(() => caches.match('/', { cacheName: V })));
  e.respondWith(caches.match(e.request, { cacheName: V, ignoreSearch: true }).then((r) => r || fetch(e.request)));
});
self.addEventListener('notificationclick', (e) => { e.notification.close(); e.waitUntil(self.clients.matchAll({ type: 'window' }).then((c) => (c[0] ? c[0].focus() : self.clients.openWindow('/')))); });
`);
console.log(`sw.js: ${list.length} files`);
