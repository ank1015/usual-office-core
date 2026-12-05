import { defineConfig, devices } from '@playwright/test';

// PREVIEW_PORT lets several checkouts test their own builds at once.
const port = Number(process.env['PREVIEW_PORT'] ?? 4173);
// The server (apps/server), the one after it.
const serverPort = port + 1;

// Chromium on Linux rounds each glyph's width to whole pixels unless hinting is off, which
// makes text wider than on macOS and Windows: the ribbon's rows would then fit differently on
// CI than where they were measured.
const chrome = {
  ...devices['Desktop Chrome'],
  launchOptions: { args: ['--font-render-hinting=none'] },
};

// The app as it ships: built, served by `vite preview`, in Chromium. No retries: a test that
// passes only sometimes is a bug to fix, not to hide.
export default defineConfig({
  fullyParallel: true,
  forbidOnly: !!process.env['CI'],
  retries: 0,
  reporter: process.env['CI'] ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: `http://localhost:${port}`,
    trace: 'retain-on-failure',
  },
  projects: [
    // The app's own browser tests.
    { name: 'app', testDir: 'apps/web/e2e', use: chrome },
    // The spec's acceptance tests (spec/README.md).
    {
      name: 'spec',
      testDir: 'spec/acceptance',
      // Only the browser tests: the engine's are .test.ts, run by vitest.
      testMatch: '**/*.spec.ts',
      use: chrome,
    },
    // The app served by the real Worker, with its API and a local D1 database.
    {
      name: 'server',
      testDir: 'apps/server/e2e',
      use: { ...chrome, baseURL: `http://localhost:${serverPort}` },
    },
  ],
  webServer: [
    {
      command: `pnpm --filter @usual-office/web preview --port ${port} --strictPort --bypass-lock`,
      url: `http://localhost:${port}`,
      reuseExistingServer: !process.env['CI'],
    },
    {
      // A fresh database each run, made by the migrations; codes returned by the test hook,
      // not sent.
      command: `pnpm --filter @usual-office/server serve:e2e ${serverPort}`,
      url: `http://localhost:${serverPort}`,
      reuseExistingServer: !process.env['CI'],
    },
  ],
});
