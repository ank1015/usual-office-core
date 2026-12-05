import { expect, test } from '@playwright/test';

import { newDocument } from '../../../spec/acceptance/doc-fixtures.ts';
import { choose } from './ribbon.ts';

test('[DOCS-TAB-005] clicking a title selects it, Enter saves, and Escape cancels', async ({
  page,
}) => {
  await newDocument(page);
  const name = page.getByRole('textbox', { name: 'File name' });
  const selected = () =>
    name.evaluate((input: HTMLInputElement) =>
      input.value.slice(input.selectionStart ?? 0, input.selectionEnd ?? 0),
    );
  await name.click();
  await expect.poll(selected).toBe('Untitled document');
  await page.keyboard.type('Draft');
  await name.press('ControlOrMeta+a');
  await expect.poll(selected).toBe('Draft');
  const saveStatus = page.getByRole('status').first();
  await saveStatus.evaluate((element) => {
    const observer = new MutationObserver(() => {
      if (element.textContent.includes('Saving…')) {
        document.body.dataset['sawSaving'] = 'true';
        observer.disconnect();
      }
    });
    observer.observe(element, { childList: true, characterData: true, subtree: true });
  });
  await name.press('Enter');
  await expect(saveStatus).toHaveText('Saved to this device');
  await expect(page.locator('body')).toHaveAttribute('data-saw-saving', 'true');
  await name.click();
  await page.keyboard.type('Discarded name');
  await name.press('Escape');
  await expect(name).toHaveValue('Draft');
  await page.reload();
  await expect(name).toHaveValue('Draft');
  await page.getByRole('button', { name: 'Comments', exact: true }).click();
  await expect(page.getByRole('complementary', { name: 'Comments' })).toBeVisible();
});

test('[DOCS-TAB-006] menu labels render a full ellipsis glyph', async ({ page }) => {
  await newDocument(page);
  await page.getByRole('tab', { name: 'Layout' }).click();
  await page.getByRole('button', { name: 'Margins', exact: true }).click();
  const item = page.getByRole('menuitem', { name: 'Custom Margins…' });
  await expect(item).toBeVisible();
  expect(
    await item.evaluate(async (element) => {
      await document.fonts.ready;
      const canvas = document.createElement('canvas').getContext('2d');
      if (!canvas) return false;
      const style = getComputedStyle(element);
      if (!style.fontFamily.includes('UI Ellipsis')) return false;
      const glyph = await document.fonts.load('40px "UI Ellipsis"', '…');
      if (!glyph.length) return false;
      canvas.font = `${style.fontWeight} 40px ${style.fontFamily}`;
      return (
        canvas.measureText('…').actualBoundingBoxRight +
          canvas.measureText('…').actualBoundingBoxLeft >
        2 * canvas.measureText('.').width
      );
    }),
  ).toBe(true);
  await page.keyboard.press('Escape');
  await page.getByRole('tab', { name: 'Insert' }).click();
  await page.getByRole('button', { name: 'Table', exact: true }).click();
  await expect(page.getByText('Choose row and column', { exact: true })).toBeVisible();
});

test('[DOCS-LAYOUT-005, DOCS-LAYOUT-006] Layout converts typed units and rejects an oversized indent', async ({
  page,
}) => {
  await newDocument(page);
  await page.keyboard.type('Measure this');
  await page.getByRole('tab', { name: 'Layout' }).click();
  const indent = page.getByRole('spinbutton', { name: 'Left' });
  await indent.fill('2 cm');
  await indent.press('Enter');
  await expect(indent).toHaveValue('0.7874');
  await indent.fill('999"');
  await indent.press('Enter');
  await expect(page.getByRole('alert')).toContainText('The measurement must be between');
  await expect(indent).toHaveValue('0.7874');
  await choose(page, 'Size', 'More Paper Sizes…');
  const size = page.getByRole('dialog', { name: 'Paper Size' });
  await size.getByRole('textbox', { name: 'Width' }).fill('18 cm');
  await size.getByRole('textbox', { name: 'Height' }).fill('12 in');
  await size.getByRole('button', { name: 'OK' }).click();
  const paper = page.getByRole('region', { name: 'Document pages' }).locator('.doc-page').first();
  await expect(paper).toHaveCSS('height', '1152px');
  await page.keyboard.press('ControlOrMeta+z');
  await expect(paper).toHaveCSS('height', '1056px');
});

test('[DOCS-VIEW-002, DOCS-VIEW-006] wheel zoom and Separate Pages update the editor', async ({
  page,
}) => {
  await newDocument(page);
  await page.keyboard.type('First page');
  await page.keyboard.press('ControlOrMeta+Enter');
  await page.keyboard.type('Second page');
  await page.getByRole('tab', { name: 'View', exact: true }).click();
  const status = page.getByRole('group', { name: 'Document status' });
  const canvas = page.getByRole('region', { name: 'Document pages' });
  const papers = canvas.locator('.doc-page');
  const toggle = page.getByRole('button', { name: 'Separate Pages' });
  await expect(status).toContainText('Page 2 of 2');
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-pressed', 'false');
  await expect(status).not.toContainText('Page 2 of 2');
  await expect(papers).toHaveCount(2);
  await expect
    .poll(() =>
      papers.evaluateAll(
        ([first, second]) =>
          (second?.getBoundingClientRect().top ?? 0) - (first?.getBoundingClientRect().bottom ?? 0),
      ),
    )
    .toBe(0);
  await canvas.hover();
  await page.keyboard.down('Control');
  await page.mouse.wheel(0, -80);
  await page.keyboard.up('Control');
  await expect(status.getByRole('button', { name: 'Zoom', exact: true })).toHaveText('110%');
  await toggle.click();
  await expect(status).toContainText('Page 2 of 2');
});

test('[DOCS-LAYOUT-007] page border custom edges, text distances and first-page scope', async ({
  page,
}) => {
  await newDocument(page);
  await page.keyboard.type('First');
  await page.keyboard.press('ControlOrMeta+Enter');
  await page.keyboard.type('Second');
  await page.getByRole('tab', { name: 'Layout' }).click();
  await page.getByRole('button', { name: 'Page Borders', exact: true }).click();
  await page.getByRole('menuitem', { name: 'More Border Options…', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Page Borders' });
  await expect(dialog.getByRole('radio')).toHaveCount(5);
  await dialog.getByRole('radio', { name: 'Custom' }).check();
  await dialog.getByRole('checkbox', { name: 'Bottom' }).uncheck();
  await dialog.getByRole('combobox', { name: 'Apply to' }).click();
  await dialog.getByRole('option', { name: 'First page only', exact: true }).click();
  await dialog.getByRole('button', { name: 'Options…' }).click();
  await dialog.getByRole('combobox', { name: 'Measure from' }).click();
  await dialog.getByRole('option', { name: 'Text', exact: true }).click();
  await dialog.getByRole('spinbutton', { name: 'Top margin' }).fill('12');
  await dialog.getByRole('button', { name: 'OK' }).click();
  const paper = page.getByRole('region', { name: 'Document pages' }).locator('.doc-page');
  await expect(paper.last()).toHaveAttribute('data-border-hidden', 'true');
  expect(
    await paper.first().evaluate((element) => {
      const border = getComputedStyle(element, '::before');
      return [border.top, border.borderBottomWidth];
    }),
  ).toEqual(['80px', '0px']);
  await choose(page, 'File', 'Print');
  const preview = page.getByRole('dialog', { name: 'Print Preview' });
  await expect(preview.getByRole('group', { name: 'Page 2', exact: true })).toHaveAttribute(
    'data-border-hidden',
    'true',
  );
  await preview.getByRole('button', { name: 'Close' }).click();
  await page.keyboard.press('ControlOrMeta+z');
  await expect(paper.last()).not.toHaveAttribute('data-border-hidden', 'true');
});

test('[DOCS-LAYOUT-008] line numbers continue across pages, restart, suppress and undo', async ({
  page,
}) => {
  await newDocument(page);
  await page.keyboard.type('First');
  await page.keyboard.press('Shift+Enter');
  await page.keyboard.type('Still the first paragraph');
  await page.keyboard.press('ControlOrMeta+Enter');
  await page.keyboard.type('Second');
  await page.getByRole('tab', { name: 'Layout' }).click();
  const canvas = page.getByRole('region', { name: 'Document pages' });
  const numbers = canvas.locator('[data-line-number]');
  await choose(page, 'Line Numbers', 'Continuous');
  await expect(numbers).toHaveText(['1', '2', '3']);
  await choose(page, 'Line Numbers', 'Restart Each Page');
  await expect(numbers).toHaveText(['1', '2', '1']);
  await choose(page, 'Line Numbers', 'Suppress for Current Paragraph');
  await expect(numbers).toHaveText(['1', '2']);
  await page.keyboard.press('ControlOrMeta+z');
  await expect(numbers).toHaveText(['1', '2', '1']);
  await choose(page, 'Line Numbers', 'Line Numbering Options…');
  const options = page.getByRole('dialog', { name: 'Line Numbering Options' });
  await options.getByRole('spinbutton', { name: 'Start at' }).fill('4');
  await options.getByRole('spinbutton', { name: 'Count by' }).fill('2');
  await options.getByRole('button', { name: 'OK' }).click();
  await expect(numbers).toHaveText(['4', '4']);
});
