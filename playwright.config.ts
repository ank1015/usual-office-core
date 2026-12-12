import { defineConfig, devices } from '@playwright/test';

// PREVIEW_PORT lets several checkouts test their own builds at once.
const port = Number(process.env['PREVIEW_PORT'] ?? 4173);
// The embed's example site (scripts/serve-embed.ts), beside the app's.
const embedPort = port + 100;

// Chromium on Linux rounds each glyph's width to whole pixels unless hinting is off, which
// makes text wider than on macOS and Windows: the ribbon's rows would then fit differently on
// CI than where they were measured.
const chrome = {
  ...devices['Desktop Chrome'],
  launchOptions: { args: ['--font-render-hinting=none'] },
};

// The app as it ships: built, served by `vite preview`, in Chromium, and the embed in Firefox
// and WebKit too. No retries: a test that passes only sometimes is a bug to fix, not to hide.
export default defineConfig({
  fullyParallel: true,
  // CI's runners have 4 cores; Playwright's default would use half of them.
  ...(process.env['CI'] ? { workers: 4 } : {}),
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
    // The embed on a plain page under a strict Content Security Policy (examples/embed-script).
    {
      name: 'embed',
      testDir: 'packages/embed/e2e',
      use: { ...chrome, baseURL: `http://localhost:${embedPort}` },
    },
    // The embed in Firefox and WebKit: its own suite, and the app's tests of an embedded editor.
    ...(['firefox', 'webkit'] as const).flatMap((browser) => {
      const use =
        browser === 'firefox'
          ? {
              ...devices['Desktop Firefox'],
              // The page may read the clipboard, as Chromium's permissions let it.
              launchOptions: {
                firefoxUserPrefs: {
                  'dom.events.asyncClipboard.readText': true,
                  'dom.events.asyncClipboard.clipboardItem': true,
                  'dom.events.testing.asyncClipboard': true,
                },
              },
            }
          : devices['Desktop Safari'];
      // Firefox and WebKit open the editor more slowly than Chromium, the more so on CI's
      // runners: a framed editor's first load there passes Playwright's default 5 s, and a
      // test of several kinds of tab its default 30 s.
      const expect = { timeout: 15_000 };
      const timeout = 90_000;
      return [
        {
          name: `embed-${browser}`,
          testDir: 'packages/embed/e2e',
          expect,
          timeout,
          use: { ...use, baseURL: `http://localhost:${embedPort}` },
        },
        {
          name: `app-embed-${browser}`,
          testDir: 'apps/web/e2e',
          testMatch: 'embed*.spec.ts',
          expect,
          timeout,
          use,
        },
      ];
    }),
    {
      name: 'spec',
      testDir: 'spec/acceptance',
      // Only the browser tests: the engine's are .test.ts, run by vitest.
      testMatch: '**/*.spec.ts',
      use: chrome,
    },
  ],
  webServer: [
    {
      command: `pnpm --filter @usual-office/web preview --port ${port} --strictPort --bypass-lock`,
      url: `http://localhost:${port}`,
      reuseExistingServer: !process.env['CI'],
    },
    {
      command: `node scripts/serve-embed.ts ${embedPort}`,
      url: `http://localhost:${embedPort}`,
      reuseExistingServer: !process.env['CI'],
    },
  ],
});
