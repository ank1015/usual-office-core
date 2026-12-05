import { test, expect } from '@playwright/test';
import { choose, selectIn } from './ribbon.ts';
import { newDocument, text } from '../../../spec/acceptance/doc-fixtures.ts';

test('[DOCS-SECTION-001] an odd-page section changes only the following paper and can be deleted', async ({
  page,
}) => {
  await newDocument(page);
  const tab = (name: string) => page.getByRole('tab', { name, exact: true });
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const item = (name: string) => page.getByRole('menuitem', { name, exact: true });
  await page.keyboard.type('Front');
  await tab('Layout').click();
  await button('Breaks').click();
  await item('Odd Page').click();
  await page.keyboard.type('Appendix');
  await expect(page.getByText('Page 3 of 3', { exact: true })).toBeVisible();
  await button('Orientation').click();
  await page.getByRole('menuitemradio', { name: 'Landscape' }).click();
  const sheets = page.locator('.doc-pages > .doc-page');
  await expect(sheets.first()).toHaveCSS('width', '816px');
  await expect(sheets.last()).toHaveCSS('width', '1056px');
  const mark = page.getByRole('separator', { name: 'Section Break (Odd Page)' });
  await expect(mark).toHaveCount(0);
  await tab('Home').click();
  await button('More Paragraph Options').click();
  await page.getByRole('menuitemcheckbox', { name: 'Show/Hide ¶' }).click();
  await expect(mark).toHaveCount(1);
  await expect(mark).toBeVisible();
  await page.keyboard.press('Control+Shift+8');
  await expect(mark).toHaveCount(0);
  await page.keyboard.press('ControlOrMeta+Shift+8');
  await expect(mark).toHaveCount(1);
  await mark.focus();
  await page.keyboard.press('Delete');
  await expect(sheets).toHaveCount(1);
  await page.keyboard.press('ControlOrMeta+z');
  await expect(sheets).toHaveCount(3);
});

test('[DOCS-SECTION-002] edit a first-page header, tab stops and Roman page fields', async ({
  page,
}) => {
  await newDocument(page);
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await page.keyboard.type('Front');
  await page.keyboard.press('ControlOrMeta+Enter');
  await page.keyboard.type('Body');
  await page.getByRole('group', { name: 'Header, page 1', exact: true }).dblclick();
  await expect(page.getByRole('tab', { name: 'Header & Footer' })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await button('Options').click();
  await page.getByRole('menuitemcheckbox', { name: 'Different First Page' }).click();
  const header = page.getByRole('textbox', { name: 'Header, page 1', exact: true });
  await expect(header).toBeFocused();
  for (const word of ['Left', 'Centre', 'Right']) {
    if (word !== 'Left') await page.keyboard.press('Tab');
    await page.keyboard.type(word);
  }
  const bounds = await header.getByRole('paragraph').evaluate((p) =>
    [...p.querySelectorAll('[data-at]')]
      .filter((e) => ['Left', 'Centre', 'Right'].includes(e.textContent ?? ''))
      .map((e) => {
        const r = e.getBoundingClientRect();
        return {
          mid: r.left + r.width / 2 - p.getBoundingClientRect().left,
          end: r.right - p.getBoundingClientRect().left,
        };
      }),
  );
  expect(bounds[1]?.mid).toBeCloseTo(312, 0);
  expect(bounds[2]?.end).toBeCloseTo(624, 0);
  await expect(page.getByRole('group', { name: 'Header, page 2', exact: true })).toHaveText('');
  await button('Close Preview').click();
  await page.getByRole('tab', { name: 'Insert', exact: true }).click();
  await button('Page Numbers').click();
  await page.getByRole('menuitemcheckbox', { name: 'Include Page Count' }).click();
  await page.getByRole('menuitem', { name: 'Bottom Center' }).click();
  await button('Page Numbers').click();
  await page.getByRole('menuitem', { name: 'Manage Page Number' }).click();
  const dialog = page.getByRole('dialog', { name: 'Page Number Settings' });
  await selectIn(dialog.getByRole('combobox'), 'i, ii, iii, …');
  await dialog.getByLabel('Start at:', { exact: true }).check();
  await dialog.getByRole('spinbutton').fill('3');
  await dialog.getByRole('button', { name: 'OK' }).click();
  await expect(page.getByRole('group', { name: 'Footer, page 2', exact: true })).toContainText(
    'Page iv of 2',
  );
  await expect(text(page)).toBeVisible();
});

test('[DOCS-SECTION-001] imported newsletter keeps the continuous columns and landscape appendix', async ({
  page,
}) => {
  await page.goto('/');
  await page
    .getByLabel('Import Word document')
    .setInputFiles('crates/core/tests/fixtures/5-newsletter.docx');
  const sheets = page.locator('.doc-pages > .doc-page');
  await expect(sheets).toHaveCount(3);
  await expect(sheets.nth(1)).toHaveCSS('width', '816px');
  await expect(sheets.nth(2)).toHaveCSS('width', '1056px');
  await page.getByRole('button', { name: 'More Paragraph Options', exact: true }).click();
  await page.getByRole('menuitemcheckbox', { name: 'Show/Hide ¶' }).click();
  await expect(page.getByRole('separator', { name: 'Section Break (Continuous)' })).toBeVisible();
  await expect(text(page).locator('[data-column="1"]').first()).toBeVisible();
  await page.emulateMedia({ media: 'print' });
  await expect(page.getByRole('separator', { name: /^Section Break/ }).first()).toBeHidden();
  await expect(page.getByRole('group', { name: 'Page 3', exact: true })).toContainText(
    /landscape appendix/i,
  );
});

test('[DOCS-SECTION-002] linked headers can be edited independently and linked again', async ({
  page,
}) => {
  await newDocument(page);
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const tab = (name: string) => page.getByRole('tab', { name, exact: true });
  await page.keyboard.type('First');
  await tab('Layout').click();
  await button('Breaks').click();
  await page.getByRole('menuitem', { name: 'Next Page', exact: true }).click();
  await page.keyboard.type('Second');
  await page.getByRole('group', { name: 'Header, page 1', exact: true }).dblclick();
  await page.keyboard.type('First header');
  await button('Next').click();
  await expect(button('Link to Previous')).toHaveAttribute('aria-pressed', 'true');
  await button('Link to Previous').click();
  await page.keyboard.press('End');
  await page.keyboard.type(' only on second');
  await expect(page.getByRole('group', { name: 'Header, page 1', exact: true })).toHaveText(
    'First header',
  );
  await expect(page.getByRole('textbox', { name: 'Header, page 2', exact: true })).toHaveText(
    'First header only on second',
  );
  await button('Previous').click();
  await expect(page.getByRole('textbox', { name: 'Header, page 1', exact: true })).toBeFocused();
  await button('Next').click();
  await button('Link to Previous').click();
  await expect(page.getByRole('textbox', { name: 'Header, page 2', exact: true })).toHaveText(
    'First header',
  );
});

test('[DOCS-LAYOUT-008] section line numbering and mixed paper agree in Print Preview', async ({
  page,
}) => {
  await newDocument(page);
  await page.keyboard.type('Front');
  await page.getByRole('tab', { name: 'Layout', exact: true }).click();
  await choose(page, 'Line Numbers', 'Continuous');
  await choose(page, 'Breaks', 'Next Page');
  await page.keyboard.type('Body');
  await choose(page, 'Orientation', 'Landscape');
  const canvas = page.getByRole('region', { name: 'Document pages' });
  await expect(canvas.locator('[data-line-number]')).toHaveText(['1', '2']);
  await choose(page, 'Line Numbers', 'Restart Each Section');
  await expect(canvas.locator('[data-line-number]')).toHaveText(['1', '1']);
  await choose(page, 'File', 'Print');
  const preview = page.getByRole('dialog', { name: 'Print Preview' });
  const sheets = preview.getByRole('group', { name: /^Page / });
  await expect(sheets).toHaveCount(2);
  await expect(sheets.nth(0)).toHaveCSS('width', '816px');
  await expect(sheets.nth(1)).toHaveCSS('width', '1056px');
  await expect(preview.locator('[data-line-number]')).toHaveText(['1', '1']);
});
