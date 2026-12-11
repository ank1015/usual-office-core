// The embed on a plain page (docs/vision.md, layer 5; examples/embed-script): one script tag
// edits a Word file, under a Content Security Policy that forbids inline scripts and styles and
// anything from elsewhere (scripts/serve-embed.ts), and the same editor works in an iframe of
// another origin over `postMessage`.
import { expect, type Page, test } from '@playwright/test';

import type { EmbedEditor } from '../src/index.ts';

/** Every Content Security Policy violation on the page, its frames' included. */
async function watchPolicy(page: Page): Promise<string[]> {
  const violations: string[] = [];
  page.on('console', (message) => {
    if (/Content Security Policy|Refused to/i.test(message.text())) violations.push(message.text());
  });
  return violations;
}

declare global {
  /** The example page's editor (examples/embed-script). */
  var editor: EmbedEditor;
}

test('one script tag edits a Word file under a strict policy', async ({ page }) => {
  const violations = await watchPolicy(page);
  await page.goto('/');
  await expect(page.getByRole('status').filter({ hasText: /^Ready$/ })).toBeVisible();
  const text = page.getByRole('textbox', { name: 'Document', exact: true });
  await expect(text).toContainText('ALEX MORGAN');

  await text.getByText('ALEX MORGAN').click();
  await page.keyboard.press('End');
  await page.keyboard.type(' (edited)');
  await expect(text).toContainText('ALEX MORGAN (edited)');
  await expect(page.locator('#status')).toHaveText('Edited');

  // The file it exports opens again, with the edit.
  await page.evaluate(async () => {
    const blob = await globalThis.editor.export('docx');
    const again = document.createElement('div');
    again.id = 'again';
    again.style.height = '400px';
    document.body.append(again);
    await globalThis.UsualOffice.mount(again, { file: blob, name: 'again.docx' }).ready;
  });
  await expect(
    page.locator('#again').getByRole('textbox', { name: 'Document', exact: true }),
  ).toContainText('ALEX MORGAN (edited)');

  // Its commands run from the page.
  expect(await page.evaluate(() => globalThis.editor.run('home.bold'))).toBe(true);
  expect(violations).toEqual([]);
});

test('an editor in a frame of another origin answers the same calls', async ({ page, baseURL }) => {
  const violations = await watchPolicy(page);
  const other = (baseURL ?? '').replace('localhost', '127.0.0.1');
  await page.goto(`/frame.html?from=${other}`);
  await expect(page.locator('#status')).toHaveText('Ready');
  const frame = page.frameLocator('iframe');
  const text = frame.getByRole('textbox', { name: 'Document', exact: true });
  await expect(text).toContainText('ALEX MORGAN');
  await text.getByText('ALEX MORGAN').click();
  await page.keyboard.press('End');
  await page.keyboard.type('!');
  await expect(text).toContainText('ALEX MORGAN!');
  await expect(page.locator('#status')).toHaveText('Edited');

  const answers = await page.evaluate(async () => ({
    commands: (await globalThis.editor.commands()).length,
    bold: await globalThis.editor.run('home.bold'),
    none: await globalThis.editor.run('no.such.command'),
    size: (await globalThis.editor.export('docx')).size,
  }));
  expect(answers.commands).toBeGreaterThan(20);
  expect(answers.bold).toBe(true);
  expect(answers.none).toBe(false);
  expect(answers.size).toBeGreaterThan(1000);
  // The page's own storage holds nothing of the editor's: it is the frame's origin's.
  expect(await page.evaluate(async () => (await indexedDB.databases()).length)).toBe(0);
  expect(violations).toEqual([]);
});
