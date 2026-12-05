import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: [
      'packages/*/test/**/*.test.ts',
      'apps/*/src/**/*.test.{ts,tsx}',
      // The server, run in workerd through Miniflare (apps/server/test/worker.ts).
      'apps/server/test/**/*.test.ts',
      // The spec's acceptance tests of the engine (spec/README.md).
      'spec/acceptance/**/*.test.ts',
    ],
    setupFiles: ['packages/core/test/setup.ts'],
  },
});
