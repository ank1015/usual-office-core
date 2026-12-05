import { expect, test } from '@playwright/test';
import { openFixture } from '../../../spec/acceptance/doc-fixtures.ts';

test('[DOCS-ACCESS-001] investigate issues, jump, apply recommended actions and undo', async ({
  page,
}) => {
  await openFixture(
    page,
    'Accessibility',
    JSON.stringify({
      version: 1,
      doc: {
        page: { width: 612, height: 792, margins: { top: 72, left: 72, bottom: 72, right: 72 } },
        blocks: [
          { id: 'h', style: 'Heading 1' },
          {
            id: 'text',
            style: 'Normal',
            runs: [{ text: 'click here', link: 'https://example.org' }],
          },
        ],
      },
    }),
  );
  const status = page.getByRole('button', { name: 'Accessibility: Investigate' });
  await expect(status).toBeVisible();
  await page.getByRole('tab', { name: 'Review' }).click();
  await page.getByRole('button', { name: 'Check Accessibility' }).click();
  const pane = page.getByRole('complementary', { name: 'Accessibility' });
  const heading = pane.getByRole('group', { name: 'Empty heading' });
  await heading.getByRole('button', { name: 'Recommended actions' }).click();
  await heading.getByRole('button', { name: 'Change to Normal' }).click();
  const link = pane.getByRole('group', { name: 'Unclear link text' });
  await link.getByRole('button', { name: 'Recommended actions' }).click();
  await link.getByRole('textbox', { name: 'Link text' }).fill('Annual report');
  await link.getByRole('button', { name: 'Apply' }).click();
  await expect(page.getByRole('button', { name: 'Accessibility: Good to go' })).toBeVisible();
  await page.getByRole('textbox', { name: 'Document', exact: true }).focus();
  await page.keyboard.press('ControlOrMeta+z');
  await expect(status).toBeVisible();
});

// An empty heading and an unclear link.
const issues = JSON.stringify({
  version: 1,
  doc: {
    page: { width: 612, height: 792, margins: { top: 72, left: 72, bottom: 72, right: 72 } },
    blocks: [
      { id: 'h', style: 'Heading 1' },
      {
        id: 'text',
        style: 'Normal',
        runs: [{ text: 'click here', link: 'https://example.org' }],
      },
    ],
  },
});
test('[DOCS-ACCESS-001] the status bar shows the verdict of the document as it opens', async ({
  page,
}) => {
  await openFixture(page, 'Accessibility', issues);
  await page.addInitScript(() => {
    const shown: string[] = [];
    Object.assign(window, { shown });
    new MutationObserver(() => {
      const label = [...document.querySelectorAll('button')]
        .map((button) => button.textContent)
        .find((text) => text.startsWith('Accessibility:'));
      if (label && shown.at(-1) !== label) shown.push(label);
    }).observe(document, { subtree: true, childList: true, characterData: true });
  });
  await page.reload();
  await expect(page.getByRole('button', { name: 'Accessibility: Investigate' })).toBeVisible();
  expect(await page.evaluate(() => (window as unknown as { shown: string[] }).shown)).toEqual([
    'Accessibility: Investigate',
  ]);
});
