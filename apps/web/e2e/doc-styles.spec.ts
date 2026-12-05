import { expect, test } from '@playwright/test';
import {
  newDocument,
  openFixture,
  paragraphs,
  text,
} from '../../../spec/acceptance/doc-fixtures.ts';

test('[DOCS-STYLE-002/003] preview, create, modify and undo a named style', async ({ page }) => {
  await newDocument(page);
  await text(page).pressSequentially('Sample');
  await expect(paragraphs(page).first()).toHaveCSS('font-variant-ligatures', 'none');
  const box = page.getByRole('combobox', { name: 'Styles', exact: true });
  await page.getByRole('button', { name: 'Styles list', exact: true }).click();
  const menu = page.getByRole('menu', { name: 'Styles', exact: true });
  await menu.getByRole('menuitemradio', { name: 'Title', exact: true }).hover();
  await expect(paragraphs(page).first()).toHaveCSS('font-size', /^37\.33/);
  await menu
    .getByRole('menuitem', { name: 'Create New Style from Selection', exact: true })
    .click();
  let dialog = page.getByRole('dialog', { name: 'Create a Style' });
  await dialog.getByLabel('Name', { exact: true }).fill('Margin note');
  await dialog.getByLabel('Size', { exact: true }).fill('14');
  await dialog.getByRole('button', { name: 'OK', exact: true }).click();
  await expect(box).toHaveValue('Margin note');
  await expect(paragraphs(page).first()).toHaveCSS('font-size', /^18\.66/);
  await page.getByRole('button', { name: 'Styles list', exact: true }).click();
  await page.getByRole('menuitem', { name: 'See More Styles', exact: true }).click();
  const pane = page.getByRole('complementary', { name: 'Styles', exact: true });
  await pane.getByRole('combobox', { name: 'Show styles' }).click();
  await page.getByRole('option', { name: 'In use', exact: true }).click();
  await expect(pane.getByRole('button', { name: 'Margin note', exact: true })).toBeVisible();
  await expect(pane.getByRole('button', { name: 'Title', exact: true })).toHaveCount(0);
  await pane.getByRole('button', { name: 'Options for Margin note' }).click();
  await page.getByRole('menuitem', { name: 'Modify Style…', exact: true }).click();
  dialog = page.getByRole('dialog', { name: 'Modify Style' });
  await dialog.getByLabel('Italic', { exact: true }).check();
  await dialog.getByRole('button', { name: 'OK', exact: true }).click();
  await expect(paragraphs(page).first()).toHaveCSS('font-style', 'italic');
  await text(page).press('ControlOrMeta+z');
  await expect(paragraphs(page).first()).toHaveCSS('font-style', 'normal');
  await page.reload();
  await expect(box).toHaveValue('Margin note');
});

test('[DOCS-STYLE-003] update Heading 1 from a different style and undo the definition', async ({
  page,
}) => {
  await newDocument(page);
  await text(page).pressSequentially('Reference');
  await text(page).press('ControlOrMeta+a');
  await page.getByRole('button', { name: 'Italic', exact: true }).click();
  await page.getByRole('button', { name: 'Styles list', exact: true }).click();
  await page.getByRole('menuitem', { name: 'See More Styles', exact: true }).click();
  const pane = page.getByRole('complementary', { name: 'Styles', exact: true });
  await pane.getByRole('button', { name: 'Options for Heading 1', exact: true }).click();
  await page
    .getByRole('menuitem', { name: 'Update Heading 1 to Match Selection', exact: true })
    .click();
  await expect(pane.getByRole('button', { name: 'Heading 1', exact: true })).toHaveCSS(
    'font-style',
    'italic',
  );
  await text(page).press('ControlOrMeta+z');
  await expect(pane.getByRole('button', { name: 'Heading 1', exact: true })).toHaveCSS(
    'font-style',
    'normal',
  );
});

test('[DOCS-FILE-019] Update Table refreshes authored contents and Undo restores them', async ({
  page,
}) => {
  await openFixture(
    page,
    'Contents',
    JSON.stringify({
      version: 1,
      doc: {
        page: { width: 612, height: 792, margins: { top: 72, right: 72, bottom: 72, left: 72 } },
        blocks: [
          { id: 'p1', style: 'Normal', runs: [{ text: 'Contents' }] },
          {
            kind: 'toc',
            id: 'contents',
            levels: 3,
            manualRows: [{ text: 'Earlier edition', paragraph: '', cachedPage: 'iv', level: 1 }],
          },
          { id: 'p2', style: 'Heading 1', runs: [{ text: 'Revised heading' }] },
        ],
      },
    }),
  );
  const toc = text(page).getByRole('navigation', { name: 'Table of Contents' });
  await expect(toc).toContainText('Earlier edition');
  await expect(toc).toContainText('iv');
  await page.getByRole('tab', { name: 'References', exact: true }).click();
  await page.getByRole('button', { name: 'Update Table', exact: true }).click();
  await expect(toc.getByRole('link', { name: 'Revised heading 1' })).toBeVisible();
  await text(page).press('ControlOrMeta+z');
  await expect(toc).toContainText('Earlier edition');
});

test('[DOCS-STYLE-002/003] apply a style by shortcut and edit its Font effects in the Styles pane', async ({
  page,
}) => {
  await newDocument(page);
  await text(page).pressSequentially('On the page');
  await text(page).press('Control+Shift+s');
  const apply = page.getByRole('dialog', { name: 'Apply Styles', exact: true });
  await apply.getByRole('combobox', { name: 'Style name' }).click();
  await apply.getByRole('option', { name: 'Heading 2', exact: true }).click();
  await apply.getByRole('button', { name: 'Apply', exact: true }).click();
  await expect(page.getByRole('combobox', { name: 'Styles', exact: true })).toHaveValue(
    'Heading 2',
  );
  await text(page).press('Control+Alt+Shift+s');
  const pane = page.getByRole('complementary', { name: 'Styles', exact: true });
  await pane.getByRole('button', { name: 'Options for Heading 2', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Modify Style…' }).click();
  const modify = page.getByRole('dialog', { name: 'Modify Style' });
  await modify.getByRole('combobox', { name: 'Format', exact: true }).click();
  await modify.getByRole('option', { name: 'Font', exact: true }).click();
  const font = page.getByRole('dialog', { name: 'Font', exact: true });
  await font.getByLabel('Small caps').check();
  await font.getByRole('combobox', { name: 'Underline style' }).click();
  await font.getByRole('option', { name: 'Double', exact: true }).click();
  await font.getByRole('button', { name: 'OK', exact: true }).click();
  await modify.getByRole('button', { name: 'OK', exact: true }).click();
  const sample = paragraphs(page).first().getByText('On the page');
  await expect(sample).toHaveCSS('font-variant-caps', 'small-caps');
  await expect(sample).toHaveCSS('text-decoration-style', 'double');
  await text(page).press('ControlOrMeta+z');
  await expect(sample).toHaveCSS('font-variant-caps', 'normal');
});
