import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    isolate: false,
    include: [
      'packages/*/test/**/*.test.{ts,tsx}',
      'packages/*/src/**/*.test.{ts,tsx}',
      'apps/*/src/**/*.test.{ts,tsx}',
      // The hand-kept contracts, against the code they describe (contracts/README.md).
      'contracts/test/**/*.test.ts',
      // The spec's acceptance tests of the engine (spec/README.md).
      'spec/acceptance/**/*.test.ts',
    ],
    setupFiles: ['packages/core/test/setup.ts'],
  },
});
