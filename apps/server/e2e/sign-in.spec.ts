// Signing in, in the app served by the real Worker (`wrangler dev`, a local D1 database). The
// code comes from the test hook: /api/auth/start returns it instead of sending it.

import { expect, type Page, test } from '@playwright/test';

import { newSheet } from '../../../spec/acceptance/workbooks.ts';

/** Asks for a code for `email` in the open Sign in dialog, and gives the code. */
async function askForCode(page: Page, email: string): Promise<string> {
  const dialog = page.getByRole('dialog', { name: 'Sign in' });
  await dialog.getByRole('textbox', { name: 'Email' }).fill(email);
  const [response] = await Promise.all([
    page.waitForResponse((r) => r.url().endsWith('/api/auth/start')),
    dialog.getByRole('button', { name: 'Next' }).click(),
  ]);
  const { code } = (await response.json()) as { code: string };
  await expect(page.getByRole('dialog', { name: 'Enter code' })).toBeVisible();
  return code;
}

test('signs in with a code, stays signed in, and signs out', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Sign in' }).click();
  const code = await askForCode(page, 'Sam.Lee@Example.com');

  const enter = page.getByRole('dialog', { name: 'Enter code' });
  const box = enter.getByRole('textbox', { name: 'Code sent to Sam.Lee@Example.com' });
  // A wrong code is said under the box, which keeps it to try again.
  const wrong = String((Number(code) + 1) % 1_000_000).padStart(6, '0');
  await box.fill(wrong);
  await enter.getByRole('button', { name: 'Sign in' }).click();
  await expect(enter.getByRole('alert')).toHaveText(
    "That code didn't work. Check the code and try again.",
  );
  await expect(box).toHaveAttribute('aria-invalid', 'true');

  // Pasted with a space in it, it is still the code.
  await box.fill(`${code.slice(0, 3)} ${code.slice(3)}`);
  await expect(box).toHaveValue(code);
  await enter.getByRole('button', { name: 'Sign in' }).click();
  await expect(enter).toBeHidden();
  const me = page.getByRole('button', { name: 'Account manager for sam.lee@example.com' });
  await expect(me).toHaveText('SL');

  // The session outlives the page, and shows in the editor's top bar too.
  await page.reload();
  await expect(me).toBeVisible();
  await newSheet(page);
  await expect(page.getByRole('grid', { name: 'Sheet' })).toBeVisible();
  await me.click();
  const menu = page.getByRole('menu', { name: 'Account' });
  await expect(menu).toContainText('sam.lee@example.com');
  await menu.getByRole('menuitem', { name: 'Sign out' }).click();
  await expect(page.getByRole('button', { name: 'Sign in' })).toBeVisible();

  await page.reload();
  await expect(page.getByRole('button', { name: 'Sign in' })).toBeVisible();
  await expect(me).toBeHidden();
});

test('a code tried too many times is used up; a new one can be sent', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Sign in' }).click();
  const code = await askForCode(page, 'kim@example.com');
  const enter = page.getByRole('dialog', { name: 'Enter code' });
  const box = enter.getByRole('textbox', { name: /^Code sent to/ });
  const wrong = String((Number(code) + 1) % 1_000_000).padStart(6, '0');
  for (let i = 0; i < 5; i++) {
    await box.fill(wrong);
    await enter.getByRole('button', { name: 'Sign in' }).click();
    // Each try is answered before the next.
    await expect(enter.getByRole('button', { name: 'Sign in' })).toBeEnabled();
  }
  await expect(enter.getByRole('alert')).toHaveText(
    "That code didn't work too many times. Send a new code.",
  );

  const [response] = await Promise.all([
    page.waitForResponse((r) => r.url().endsWith('/api/auth/start')),
    enter.getByRole('button', { name: 'Send a new code' }).click(),
  ]);
  const { code: fresh } = (await response.json()) as { code: string };
  await box.fill(fresh);
  await enter.getByRole('button', { name: 'Sign in' }).click();
  await expect(
    page.getByRole('button', { name: 'Account manager for kim@example.com' }),
  ).toHaveText('K');
});

test('an address that is not one is said in the dialog', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Sign in' }).click();
  const dialog = page.getByRole('dialog', { name: 'Sign in' });
  await dialog.getByRole('textbox', { name: 'Email' }).fill('sam@example');
  await dialog.getByRole('button', { name: 'Next' }).click();
  await expect(dialog.getByRole('alert')).toHaveText('Enter a valid email address.');
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
});

test('signed out and offline, Sign in says it needs the network', async ({ page, context }) => {
  await page.goto('/');
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null, undefined, {
    timeout: 10_000,
  });
  await context.setOffline(true);
  await page.reload();
  await page.getByRole('button', { name: 'Sign in' }).click();
  const dialog = page.getByRole('dialog', { name: 'Sign in' });
  await expect(dialog.getByRole('alert')).toHaveText(
    "You're offline. Connect to the internet to sign in.",
  );
  await dialog.getByRole('textbox', { name: 'Email' }).fill('sam@example.com');
  await dialog.getByRole('button', { name: 'Next' }).click();
  await expect(dialog.getByRole('alert')).toHaveText(
    "You're offline. Connect to the internet to sign in.",
  );
  await context.setOffline(false);
  await expect(dialog.getByRole('alert')).toBeHidden();
});

test('the service worker never answers for the API', async ({ page, context }) => {
  await page.goto('/');
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null, undefined, {
    timeout: 10_000,
  });
  // Opened as a page, the API is the server's answer, not the app.
  const response = await page.goto('/api/me');
  expect(response?.headers()['content-type']).toContain('application/json');
  expect(await response?.json()).toEqual({ error: 'signed_out' });

  await page.goto('/');
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null);
  const cached = await page.evaluate(async () => {
    const urls = [];
    for (const name of await caches.keys()) {
      for (const request of await (await caches.open(name)).keys()) urls.push(request.url);
    }
    return urls;
  });
  expect(cached.length).toBeGreaterThan(0);
  expect(cached.filter((url) => new URL(url).pathname.startsWith('/api'))).toEqual([]);

  await context.setOffline(true);
  const offline = await page.evaluate(() =>
    fetch('/api/me').then(
      () => 'answered',
      () => 'failed',
    ),
  );
  expect(offline).toBe('failed');
});
