// The canvas panels' harness page (apps/web/harness/canvas-panels.html), for tests of the
// export, import, prototype, comment, token and asset parts on their own.

import { expect, type Page } from '@playwright/test';

/** A red 1 × 1 PNG. */
export const RED_PNG =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==';

export async function openHarness(page: Page) {
  await page.setViewportSize({ width: 1512, height: 806 });
  await page.goto('/harness/canvas-panels.html');
  await expect(page.locator('body[data-ready="true"]')).toBeAttached();
}

/** A frame's source: a body with this markup and a reset. */
export const doc = (body: string, head = '') =>
  `<!doctype html><html><head><style>html,body{margin:0}</style>${head}</head><body>${body}</body></html>`;
