// Runs everything locally: engine (:8989), tiles (:8993), API worker + built app (:8787) and, with --hot, Vite (:5173).
import { spawn, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
const root = new URL('..', import.meta.url).pathname, hot = process.argv.includes('--hot'), kids = [];
const need = (p, how) => { if (!existsSync(root + p)) { console.error(`missing ${p} -> ${how}`); process.exit(1); } };
need('engine/target/seen-route-engine.jar', 'npm run engine:build'); need('data/ksa/graph-cache/properties', 'npm run data:ksa'); need('data/tiles/basemap.pmtiles', 'npm run data:tiles');
if (!existsSync(root + 'apps/web/dist/sw.js')) spawnSync('npm', ['run', 'build'], { cwd: root, stdio: 'inherit' });
const run = (cmd, args, env = {}, cwd = root) => { const p = spawn(cmd, args, { cwd, env: { ...process.env, ...env }, stdio: 'inherit' }); kids.push(p); p.on('exit', (c) => { if (c) { console.error(cmd, 'exited', c); stop(); } }); };
const stop = () => { kids.forEach((k) => k.kill()); process.exit(); };
process.on('SIGINT', stop); process.on('SIGTERM', stop);
run('engine/run.sh', ['ksa']); run('node', ['scripts/tiles.mjs']);
spawnSync('npx', ['wrangler', 'd1', 'migrations', 'apply', 'DB', '--local'], { cwd: root + 'apps/worker', stdio: 'inherit', env: { ...process.env, CI: '1' } });
run('npx', ['wrangler', 'dev', '--port', '8787', '--var', 'ENGINE_URL:http://127.0.0.1:8989', '--var', 'TILES_ORIGIN:http://127.0.0.1:8993'], {}, root + 'apps/worker/');
if (hot) run('npx', ['vite'], {}, root + 'apps/web/');
console.log('app: http://127.0.0.1:8787');
