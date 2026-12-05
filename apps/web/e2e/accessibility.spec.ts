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
