import react from '@vitejs/plugin-react';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { defineConfig } from 'vite';

/** Server-free trial of one region: npm run trial (after scripts/data/trial-region.sh). Output: apps/web/dist-trial, any static host. */
const from = new URL('../../data/', import.meta.url).pathname, out = new URL('dist-trial/', import.meta.url).pathname;
// Hosts of single pages often serve text files only, so each file is a JSON list of base64 pieces.
const text = (b: Buffer) => { const l: string[] = []; for (let i = 0; i < b.length; i += 196608) l.push(`"${b.subarray(i, i + 196608).toString('base64')}"`); return `[\n${l.join(',\n')}\n]\n`; };
const packed: Record<string, string> = { 'map.json': text(readFileSync(`${from}tiles/riyadh.pmtiles`)) };
for (const f of ['roads.bin', 'places.tsv', 'nodes.tsv']) packed[`${f.split('.')[0]}.json`] = text(gzipSync(readFileSync(`${from}local/${f}`), { level: 9 }));
const sizes = Object.fromEntries(Object.entries(packed).map(([k, v]) => [k, v.length]));
process.env.VITE_TRIAL = '1'; process.env.VITE_TRIAL_SIZES = JSON.stringify(sizes);
export default defineConfig({
  base: './', publicDir: false,
  resolve: { alias: [{ find: /^.*\/trial\/none\.ts$/, replacement: new URL('src/trial/client.ts', import.meta.url).pathname }] },
  plugins: [react(), {
    name: 'seen-trial',
    transformIndexHtml: (h) => h.replace(/\s*<link rel="(manifest|icon|apple-touch-icon)"[^>]*>/g, '').replace(/(<title>)[^<]*(<\/title>)/, '$1سين | المسار — تجربة الرياض$2\n    <meta name="claude:search" content="نسخة تجربة تعمل داخل المتصفح من تطبيق سين المسار: خريطة عربية لمدينة الرياض وتخطيط مسارات بالسيارة وفق تفضيلات القيادة مثل تجنب الجسور والأنفاق واستبعاد شوارع محددة، مع البحث والمقارنة والمحاكاة. Arabic RTL route planner and map for Riyadh.">')
      .replace('<div id="root"></div>', '<div id="root"><div class="trial-load"><strong>سين | المسار</strong><progress id="load" max="1" value="0" aria-label="التحميل"></progress><span id="load-text" role="status">تحميل خريطة الرياض وشبكة طرقها…</span><small>نسخة تجربة تغطي مدينة الرياض. نحو 30 ميجابايت، ويُحسب المسار داخل جهازك.</small></div></div>'),
    closeBundle() { mkdirSync(`${out}data`, { recursive: true }); for (const [k, v] of Object.entries(packed)) writeFileSync(`${out}data/${k}`, v); writeFileSync(`${out}data/service-roads.json`, readFileSync(`${from}local/service-roads.json`)); },
  }],
  worker: { format: 'iife' },
  build: { target: 'es2022', outDir: 'dist-trial', chunkSizeWarningLimit: 1500, modulePreload: false },
});
