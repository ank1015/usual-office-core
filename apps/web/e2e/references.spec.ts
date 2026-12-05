import { expect, test } from '@playwright/test';
import { newDocument } from '../../../spec/acceptance/doc-fixtures.ts';

test('[DOCS-REF-003] bookmark selection, internal link, copy and reopen', async ({
  page,
  context,
}) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await newDocument(page);
  const body = page.getByRole('textbox', { name: 'Document', exact: true });
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await expect(body).toBeFocused();
  await page.keyboard.type('Named text');
  await page.keyboard.press('Shift+Home');
  await page.getByRole('tab', { name: 'Insert', exact: true }).click();
  await button('Bookmark').click();
  await page.getByLabel('Bookmark name').fill('Source');
  await button('Add').click();
  await body.focus();
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');
  await button('Link').click();
  await page.getByRole('combobox', { name: 'Link to', exact: true }).selectOption('internal');
  await page
    .getByRole('combobox', { name: 'Headings and bookmarks' })
    .selectOption({ label: 'Source' });
  await page.getByRole('dialog').getByRole('button', { name: 'Insert', exact: true }).click();
  const link = body.getByRole('link', { name: 'Source' });
  await link.hover();
  await button('Copy link').click();
  const url = await page.evaluate(() => navigator.clipboard.readText());
  expect(url).toContain('?at=');
  await expect(page.getByText('Saved to this device', { exact: true }).first()).toBeVisible();
  await page.goto(url);
  await page.reload();
  await expect(body).toBeFocused();
  await expect
    .poll(() =>
      page.evaluate(
        () => document.getSelection()?.focusNode?.parentElement?.closest('p')?.textContent,
      ),
    )
    .toBe('Named text');
});

test('[DOCS-REF-004] a custom contents table can omit heading links and page numbers', async ({
  page,
}) => {
  await newDocument(page);
  const body = page.getByRole('textbox', { name: 'Document', exact: true });
  await expect(body).toBeFocused();
  await page.keyboard.type('Introduction');
  await page.keyboard.press('ControlOrMeta+Alt+1');
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');
  await page.getByRole('tab', { name: 'References' }).click();
  await page.getByRole('button', { name: 'Custom Table of Contents', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Custom Table of Contents' });
  await dialog.getByRole('spinbutton', { name: 'Show levels' }).fill('9');
  await dialog.getByRole('checkbox', { name: 'Show page numbers' }).uncheck();
  await dialog.getByRole('checkbox', { name: 'Use hyperlinks' }).uncheck();
  await dialog.getByRole('button', { name: 'OK' }).click();
  const toc = body.getByRole('navigation', { name: 'Table of Contents' });
  await expect(toc).toHaveText('ContentsIntroduction');
  await expect(toc.getByRole('link')).toHaveCount(0);
});

test('[DOCS-REF-005] format notes, convert them and undo', async ({ page }) => {
  await newDocument(page);
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await page.getByRole('tab', { name: 'References' }).click();
  await button('Insert Footnote').click();
  await page.keyboard.type('Reference text');
  await button('Footnote and Endnote Options').click();
  const dialog = page.getByRole('dialog', { name: 'Footnote and Endnote' });
  await dialog.getByRole('combobox', { name: 'Number format' }).selectOption('lowerLetter');
  await dialog.getByRole('spinbutton', { name: 'Start at' }).fill('3');
  await button('Apply').click();
  await expect(page.getByRole('textbox', { name: 'Footnote c' })).toHaveText('Reference text');
  await button('Footnote and Endnote Options').click();
  await button('Convert footnotes to endnotes').click();
  await expect(page.getByRole('textbox', { name: 'Endnote i' })).toHaveText('Reference text');
  await page.getByRole('textbox', { name: 'Endnote i' }).click();
  await page.keyboard.press('ControlOrMeta+z');
  await expect(page.getByRole('textbox', { name: 'Footnote c' })).toHaveText('Reference text');
});

test('[DOCS-REF-006] a caption is numbered and Update Field refreshes its cross-reference', async ({
  page,
}) => {
  await newDocument(page);
  const body = page.getByRole('textbox', { name: 'Document', exact: true });
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await body.pressSequentially('Photograph');
  await page.getByRole('tab', { name: 'References' }).click();
  await button('Insert Caption').click();
  await page.getByRole('textbox', { name: 'Caption text' }).fill('Harbor');
  await button('OK').click();
  const caption = body.getByRole('paragraph').filter({ hasText: 'Figure 1 Harbor' });
  await expect(caption).toBeVisible();
  await caption.click();
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');
  await button('Cross-reference').click();
  const dialog = page.getByRole('dialog', { name: 'Cross-reference' });
  await dialog.getByRole('combobox', { name: 'Reference type' }).selectOption('Caption');
  await dialog.getByRole('button', { name: 'Insert' }).click();
  const field = body.locator('[data-doc-object="reference"]');
  await expect(field).toHaveText('Figure 1 Harbor');
  await caption.first().click();
  await page.keyboard.press('End');
  await page.keyboard.type(' view');
  await button('Update Field').click();
  await expect(field).toHaveText('Figure 1 Harbor view');
});
