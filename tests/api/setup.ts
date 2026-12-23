import { execSync, spawn } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import engine from '../engine/setup.ts';
/** Runs the real worker (workerd + local D1) against the synthetic engine. */
export default async function () {
  const stopEngine = await engine();
  const state = mkdtempSync(`${tmpdir()}/seen-d1-`), cwd = 'apps/worker', env = { ...process.env, CI: '1', WRANGLER_SEND_METRICS: 'false' };
  execSync(`npx wrangler d1 migrations apply seen-route --local --persist-to ${state}`, { cwd, env, stdio: 'pipe' });
  const child = spawn('npx', ['wrangler', 'dev', '--port', '8788', '--persist-to', state, '--var', 'ENGINE_URL:http://127.0.0.1:8991', '--var', 'ADMIN_SETUP_TOKEN:test-setup-token', '--show-interactive-dev-session=false'], { cwd, env, detached: true, stdio: 'ignore' });
  const up = () => fetch('http://127.0.0.1:8788/api/health').then((r) => r.ok).catch(() => false);
  for (let i = 0; i < 60 && !(await up()); i++) await new Promise((r) => setTimeout(r, 500));
  if (!(await up())) throw new Error('worker did not start');
  return () => { process.kill(-child.pid!); stopEngine?.(); };
}
