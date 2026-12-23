import { defineConfig } from '@playwright/test';
/** Needs the real engine on :8989 and tiles on :8993 (npm run dev starts both). The worker under test is separate and starts with an empty database. */
const gl = { launchOptions: { args: ['--use-gl=swiftshader', '--enable-webgl', '--ignore-gpu-blocklist'] } };
export default defineConfig({
  testDir: 'tests/e2e', timeout: 45000, expect: { timeout: 12000 }, workers: 3, reporter: [['list'], ['json', { outputFile: 'test-report/e2e.json' }]],
  use: { baseURL: 'http://127.0.0.1:8789', locale: 'ar-SA', timezoneId: 'Asia/Riyadh', geolocation: { latitude: 24.7136, longitude: 46.6753 }, ...gl },
  webServer: { command: 'node scripts/e2e-server.mjs', url: 'http://127.0.0.1:8789/api/health', timeout: 60000, reuseExistingServer: false },
  projects: [
    { name: 'mobile', use: { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 1 } },
    { name: 'desktop', use: { viewport: { width: 1280, height: 800 } }, grepInvert: /@mobile/ },
  ],
});
