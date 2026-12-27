import { spawn } from 'node:child_process';
/** Reuses a running synthetic engine, otherwise starts one for the duration of the tests. */
export default async function () {
  const up = () => fetch('http://127.0.0.1:8991/health').then((r) => r.ok).catch(() => false);
  if (await up()) return;
  const child = spawn('sh', ['scripts/test-engine.sh'], { stdio: ['ignore', 'ignore', 'inherit'], detached: true });
  for (let i = 0; i < 90 && !(await up()); i++) await new Promise((r) => setTimeout(r, 1000));
  if (!(await up())) throw new Error('test engine did not start (run: npm run engine:build)');
  return () => { process.kill(-child.pid!); };
}
