import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    isolate: false,
    include: [
      'packages/*/test/**/*.test.ts',
      'apps/*/src/**/*.test.{ts,tsx}',
      // The spec's acceptance tests of the engine (spec/README.md).
      'spec/acceptance/**/*.test.ts',
    ],
    setupFiles: ['packages/core/test/setup.ts', 'packages/session/test/setup.ts'],
  },
});
