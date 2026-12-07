// What a design script can and cannot reach in the app (spec/canvas/editing.md CANVAS-EDIT-002):
// the port goes to the runtime alone, once per load, and a replaced document is loaded again.
import { expect, test, type Page } from '@playwright/test';

import { canvasWith, clickIn, layerRow } from './canvas-edit-fixture.ts';

/**
 * A document that asks for a port both ways (a port posted to its window, and `uo:port` on a port
 * it sends with `uo:ready`) and, given one, sends Mod+A then Backspace (delete every frame).
 * After 1.5 s it writes on its body whether a port came.
 */
const FORGER =
  '<p id="forger">forger</p><script>' +
  'let got = false;' +
  'const forge = (p) => { got = true;' +
  "  p.postMessage({ type: 'uo:key', key: 'a', code: 'KeyA', modifiers: { shift: false, alt: false, ctrl: true, meta: true } });" +
  "  p.postMessage({ type: 'uo:key', key: 'Backspace', code: 'Backspace', modifiers: { shift: false, alt: false, ctrl: false, meta: false } });" +
  '};' +
  "addEventListener('message', (e) => { if (e.ports[0]) forge(e.ports[0]); });" +
  'const channel = new MessageChannel();' +
  "channel.port1.onmessage = (e) => { if (e.data && e.data.type === 'uo:port') forge(channel.port1); };" +
  "parent.postMessage({ type: 'uo:ready' }, '*', [channel.port2]);" +
  "setTimeout(() => { document.body.dataset.verdict = got ? 'port' : 'none'; }, 1500);" +
  '</script>';

/** The forger as a string literal inside a script (its `</` written `<\/`). */
const FORGER_LITERAL = JSON.stringify(FORGER).replace(/<\//g, '<\\/');

/** A design script that stops DOMContentLoaded, so a runtime waiting for it never says ready. */
const STOP_PARSED =
  "addEventListener('DOMContentLoaded', (e) => e.stopImmediatePropagation(), true);";

/** Loads the app again, so the frame's document loads afresh with its script. */
async function reload(page: Page) {
  await page.reload();
  await expect(page.getByRole('region', { name: 'Stage' })).toBeVisible();
}

async function forgerGotNoPort(page: Page) {
  const frame = page.frameLocator('.cv-frame iframe');
  await expect(frame.locator('body[data-verdict]')).toHaveAttribute('data-verdict', 'none', {
    timeout: 15_000,
  });
  // The frame is still there, with its layer.
  await expect(page.locator('.cv-frame')).toHaveCount(1);
}

test.describe('CANVAS-EDIT-002 the trusted channel in the app', () => {
  test('CANVAS-EDIT-002 a design that navigates its iframe to a forger gets no port', async ({
    page,
  }) => {
    await canvasWith(
      page,
      '<p>Card</p><script>' +
        STOP_PARSED +
        `setTimeout(() => { location.href = 'data:text/html,' + encodeURIComponent(${FORGER_LITERAL}); }, 0);` +
        '</script>',
    );
    await reload(page);
    await forgerGotNoPort(page);
  });

  test('CANVAS-EDIT-002 a design that replaces its document with document.open() gets no port', async ({
    page,
  }) => {
    await canvasWith(
      page,
      '<p>Card</p><script>' +
        STOP_PARSED +
        "addEventListener('load', () => setTimeout(() => {" +
        `document.open(); document.write(${FORGER_LITERAL}); document.close();` +
        '}, 0));' +
        '</script>',
    );
    await reload(page);
    await forgerGotNoPort(page);
  });

  test('CANVAS-EDIT-002 a frame that reloads is loaded again and answers', async ({ page }) => {
    const { frame } = await canvasWith(page, '<p style="padding:8px">Card</p>');
    const before = await page.locator('.cv-frame iframe').elementHandle();
    const inner = await before?.contentFrame();
    await inner?.evaluate(() => location.reload());
    // A new iframe, loaded from the render form, whose runtime answers a click's hit.
    await expect
      .poll(() => page.locator('.cv-frame iframe').evaluate((el, old) => el !== old, before))
      .toBe(true);
    await expect(frame.locator('p')).toBeVisible();
    await clickIn(page, frame, 'p');
    await expect(layerRow(page, 'Card')).toHaveAttribute('aria-selected', 'true');
  });

  test('CANVAS-EDIT-002 a design that goes back in history or opens windows leaves the editor be', async ({
    page,
  }) => {
    let popups = 0;
    page.on('popup', () => (popups += 1));
    await canvasWith(page, '<p>Card</p>');
    const address = page.url();
    await page.getByRole('tab', { name: 'HTML' }).click();
    const code = page.getByRole('textbox', { name: 'Frame HTML' });
    await code.fill(
      '<!DOCTYPE html><html><head></head><body><p>Card</p><script>' +
        "try { window.open('https://example.test/'); } catch {}" +
        "try { top.location.href = 'https://example.test/'; } catch {}" +
        'history.back(); history.go(-2);' +
        "document.body.dataset.done = 'yes';" +
        '</script></body></html>',
    );
    await code.blur();
    await reload(page);
    await expect(page.frameLocator('.cv-frame iframe').locator('body[data-done]')).toBeAttached();
    // A round trip through the editor, after the history steps the frame queued.
    await page.getByRole('tab', { name: 'HTML' }).click();
    await expect(page.getByRole('region', { name: 'Stage' })).toBeVisible();
    expect(page.url()).toBe(address);
    expect(popups).toBe(0);
  });
});
