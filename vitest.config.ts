import { defineConfig } from 'vitest/config';
const p = (name: string, include: string[], extra = {}) => ({ test: { name, include, environment: 'node', ...extra } });
export default defineConfig({
  test: {
    projects: [
      p('unit', ['packages/core/test/*.test.ts', 'apps/web/test/*.test.ts']),
      p('engine', ['tests/engine/*.test.ts'], { testTimeout: 30000, globalSetup: ['tests/engine/setup.ts'] }),
      p('riyadh', ['tests/riyadh/*.test.ts'], { testTimeout: 90000 }),
      p('api', ['tests/api/*.test.ts'], { testTimeout: 30000, globalSetup: ['tests/api/setup.ts'] }),
    ],
  },
});
