// The acceptance tests of spec/pages/network.md that a person sees. The sites are answered here
// (Playwright routes them), so that nothing comes from the internet: what is blocked is seen in
// the page by the policy's violations, before any request is made.

import { expect, type Page, test } from '@playwright/test';

import { newSheet } from './workbooks.ts';

const tabs = (page: Page) => page.getByRole('tablist', { name: 'Sheets' });
const shown = (page: Page) => page.frameLocator('iframe[title="Page1"]');
const status = (page: Page) => page.getByRole('group', { name: 'Page status' });
const sites = (page: Page) => page.getByRole('dialog', { name: 'Allowed Sites' });

/** Loads a script from cdn.example.com and fetches from api.example.org; says what came. */
const HTML = `<p id="script">script: waiting</p><p id="fetch">fetch: waiting</p><p id="blocked">blocked: none</p>
<script>
const blocked = [];
const say = (id, text) => { document.getElementById(id).textContent = text; };
document.addEventListener('securitypolicyviolation', (e) => {
  blocked.push(e.effectiveDirective);
  say('blocked', 'blocked: ' + blocked.join(', '));
});
const script = document.createElement('script');
script.src = 'https://cdn.example.com/lib.js';
script.onload = () => say('script', 'script: ' + window.fromCdn);
script.onerror = () => say('script', 'script: failed');
document.head.append(script);
fetch('https://api.example.org/price')
  .then((r) => r.json())
  .then((j) => say('fetch', 'fetch: ' + j.price))
  .catch(() => say('fetch', 'fetch: failed'));
</script>`;

async function pageReaching(page: Page) {
  await page
    .context()
    .route('https://cdn.example.com/**', (route) =>
      route.fulfill({ contentType: 'text/javascript', body: "window.fromCdn = 'loaded';" }),
    );
  await page.context().route('https://api.example.org/**', (route) =>
    route.fulfill({
      contentType: 'application/json',
      headers: { 'access-control-allow-origin': '*' },
      body: '{"price": 42}',
    }),
  );
  await page.goto('/');
  await newSheet(page);
  await expect(page.getByRole('grid', { name: 'Sheet' })).toBeVisible();
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await page
    .getByRole('menu', { name: 'Add' })
    .getByRole('menuitem', { name: 'HTML artifact' })
    .click();
  await expect(tabs(page).getByRole('tab', { name: 'Page1' })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await page.getByRole('button', { name: 'Edit HTML' }).first().click();
  const code = page.getByRole('complementary', { name: 'Code' });
  await code.getByRole('textbox', { name: 'Page HTML' }).fill(HTML);
  await code.getByRole('button', { name: 'Apply' }).click();
  await page.getByRole('button', { name: 'Close code' }).click();
}

async function allow(page: Page, typed: string) {
  await sites(page).getByRole('textbox', { name: 'Site' }).fill(typed);
  await sites(page).getByRole('button', { name: 'Add', exact: true }).click();
}

test('[PAGES-NET-001] [PAGES-NET-002] [PAGES-NET-004] a page reaches the sites allowed, and only them', async ({
  page,
}) => {
  await pageReaching(page);
  const frame = shown(page);
  await expect(frame.getByText('script: failed')).toBeVisible();
  await expect(frame.getByText('fetch: failed')).toBeVisible();
  await expect(frame.getByText(/^blocked: /)).toHaveText(
    /script-src-elem.*connect-src|connect-src.*script-src-elem/,
  );
  await expect(status(page)).toContainText('No network');

  // Allowed in Code, by a link (its host is taken) and by name; shown by name.
  await page.getByRole('tab', { name: 'Code', exact: true }).click();
  await page.getByRole('tabpanel').getByRole('button', { name: 'Allowed Sites' }).click();
  await allow(page, 'https://cdn.example.com/lib.js');
  await allow(page, 'api.example.org');
  await expect(sites(page).getByRole('list', { name: 'Sites' }).getByRole('listitem')).toHaveText([
    /api\.example\.org/,
    /cdn\.example\.com/,
  ]);
  await expect(frame.getByText('script: loaded')).toBeVisible();
  await expect(frame.getByText('fetch: 42')).toBeVisible();
  await expect(frame.getByText('blocked: none')).toBeVisible();
  await expect(status(page)).toContainText('Reaches api.example.org, +1');

  // Taken out: the page starts again without it.
  await sites(page).getByRole('button', { name: 'Remove api.example.org' }).click();
  await expect(frame.getByText('fetch: failed')).toBeVisible();
  await expect(frame.getByText('blocked: connect-src')).toBeVisible();
  await expect(status(page)).toContainText('Reaches cdn.example.com');
  await sites(page).getByRole('button', { name: 'Done' }).click();
  await expect(sites(page)).toBeHidden();

  // Undone as one; kept with the workbook.
  await page.keyboard.press('ControlOrMeta+z');
  await expect(frame.getByText('fetch: 42')).toBeVisible();
  await expect(page.getByRole('status').first()).toHaveText('All changes saved');
  await page.reload();
  await tabs(page)
    .getByRole('tab', { name: 'Page1' })
    .click({ position: { x: 24, y: 8 } });
  await expect(status(page)).toContainText('Reaches api.example.org, +1');
  await expect(shown(page).getByText('fetch: 42')).toBeVisible();

  // The status bar opens the list too.
  await status(page)
    .getByRole('button', { name: /^Allowed Sites/ })
    .click();
  await expect(sites(page)).toBeVisible();
});

test('[PAGES-NET-003] a site on the viewer’s own network is refused, saying why', async ({
  page,
}) => {
  await pageReaching(page);
  await status(page)
    .getByRole('button', { name: /^Allowed Sites/ })
    .click();
  for (const [typed, why] of [
    ['localhost', "the viewer's own network"],
    ['printer.local', "the viewer's own network"],
    ['192.168.1.10', 'IPv4'],
    ['cdn.example.com:8443', 'a port or a path'],
  ] as const) {
    await allow(page, typed);
    await expect(sites(page).getByRole('alert')).toContainText(why);
  }
  await expect(sites(page).getByText('None')).toBeVisible();
  await expect(status(page)).toContainText('No network');
});
