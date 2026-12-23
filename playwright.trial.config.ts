import { defineConfig } from '@playwright/test';
/** The server-free trial, opened the way a host page shows it: in a sandboxed frame, with and without an origin. Needs npm run trial. */
export default defineConfig({
  testDir: 'tests/trial', timeout: 60000, expect: { timeout: 15000 }, workers: 3, fullyParallel: true, reporter: [['list'], ['json', { outputFile: 'test-report/trial.json' }]],
  use: { baseURL: 'http://127.0.0.1:8791', locale: 'ar-SA', timezoneId: 'Asia/Riyadh', viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, launchOptions: { args: ['--use-gl=swiftshader', '--enable-webgl', '--ignore-gpu-blocklist'] } },
  webServer: { command: 'node tests/trial/server.mjs', url: 'http://127.0.0.1:8791/index.html', reuseExistingServer: false },
});
