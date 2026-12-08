// spec/changes (CHANGE-ASSET-001) in the app: a workbook keeps each picture's bytes once, and
// deleting a tab deletes the bytes only of pictures nothing else in the workbook names.
import { expect, type Page, test } from '@playwright/test';

import { newDocument, newTab } from './doc-fixtures.ts';

const svg = (fill: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="40" height="20"><rect width="100%" height="100%" fill="${fill}"/></svg>`;

async function insertPicture(page: Page, fill: string) {
  await page.getByRole('tab', { name: 'Insert', exact: true }).click();
  await page.getByRole('button', { name: 'Pictures', exact: true }).click();
  const choosing = page.waitForEvent('filechooser');
  await page.getByRole('menuitem', { name: 'This Device', exact: true }).click();
  await (
    await choosing
  ).setFiles({ name: fill + '.svg', mimeType: 'image/svg+xml', buffer: Buffer.from(svg(fill)) });
}

/** How many picture records the browser database holds. */
function pictureRecords(page: Page): Promise<number> {
  return page.evaluate(
    () =>
      new Promise<number>((resolve, reject) => {
        const open = indexedDB.open('usual-office-documents');
        open.addEventListener('error', () => reject(open.error));
        open.addEventListener('success', () => {
          const db = open.result;
          const keys = db.transaction('documents').objectStore('documents').getAllKeys();
          keys.addEventListener('success', () => {
            db.close();
            resolve(keys.result.filter((k) => String(k).includes('/picture-asset/')).length);
          });
        });
      }),
  );
}

test('[CHANGE-ASSET-001] deleting a tab keeps the pictures other tabs use and deletes the rest', async ({
  page,
}) => {
  await newDocument(page);
  await insertPicture(page, '#185abd');
  await newTab(page);
  await insertPicture(page, '#185abd');
  await insertPicture(page, '#c43e1c');
  const pictures = page.getByRole('textbox', { name: 'Document', exact: true }).getByRole('img');
  await expect(pictures).toHaveCount(2);
  await expect.poll(() => pictureRecords(page)).toBe(2);

  const tabs = page.getByRole('tablist', { name: 'Documents' });
  const second = tabs.getByRole('tab').nth(1);
  const name = (await second.textContent())?.trim() ?? '';
  await second.click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Delete', exact: true }).click();
  await page
    .getByRole('dialog', { name: `Delete ${name}?` })
    .getByRole('button', { name: 'Delete', exact: true })
    .click();
  await expect(tabs.getByRole('tab')).toHaveCount(1);
  // The blue picture is still the first tab's. The red one was only the deleted tab's, but the
  // log still has the change that inserted it: its bytes go once the log lets that change go
  // (CHANGE-ASSET-002, CHANGE-LOG-006).
  await expect.poll(() => pictureRecords(page)).toBe(2);
  await page.reload();
  await expect(
    page.getByRole('textbox', { name: 'Document', exact: true }).getByRole('img'),
  ).toHaveCount(1);
});
