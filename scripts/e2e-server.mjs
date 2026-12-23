import { execSync, spawn } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
const state = mkdtempSync(`${tmpdir()}/seen-e2e-`), cwd = new URL('../apps/worker/', import.meta.url).pathname, env = { ...process.env, CI: '1', WRANGLER_SEND_METRICS: 'false' };
execSync(`npx wrangler d1 migrations apply seen-route --local --persist-to ${state}`, { cwd, env, stdio: 'ignore' });
const p = spawn('npx', ['wrangler', 'dev', '--port', '8789', '--persist-to', state, '--var', 'ENGINE_URL:http://127.0.0.1:8989', '--var', 'TILES_ORIGIN:http://127.0.0.1:8993', '--var', 'ADMIN_SETUP_TOKEN:e2e-setup-token', '--show-interactive-dev-session=false'], { cwd, env, stdio: 'ignore' });
for (const s of ['SIGTERM', 'SIGINT']) process.on(s, () => { p.kill(s); process.exit(); });
