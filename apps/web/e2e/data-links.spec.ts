import { expect, test, type Page } from '@playwright/test';
import { newDocument, newTab, openFixture, text } from '../../../spec/acceptance/doc-fixtures.ts';

const button = (p: Page, name: string) => p.getByRole('button', { name, exact: true });
const item = (p: Page, name: string) => p.getByRole('menuitem', { name, exact: true });
async function shot(p: Page, name: string) {
  if (process.env['LINK_SCREENSHOTS'])
    await p.screenshot({ path: '.notes/data-links/' + name + '.png', animations: 'disabled' });
}
function savedContent(p: Page) {
  return p.evaluate(async () => {
    const id = location.hash.split('/').at(-1) ?? '';
    return new Promise<string>((resolve, reject) => {
      const open = indexedDB.open('usual-office-documents');
      open.addEventListener('success', () => {
        const db = open.result;
        const get = db.transaction('documents').objectStore('documents').get(id);
        get.addEventListener('success', () => {
          resolve(get.result.content);
          db.close();
        });
        get.addEventListener('error', () => reject(get.error));
      });
      open.addEventListener('error', () => reject(open.error));
    });
  });
}
async function pasteLink(p: Page) {
  await text(p).focus();
  await p.keyboard.press('ControlOrMeta+Alt+v');
  const dialog = p.getByRole('dialog', { name: 'Paste Special' });
  await dialog.getByRole('combobox', { name: 'Paste as' }).click();
  await p.getByRole('option', { name: 'Paste Link', exact: true }).click();
  await dialog.getByRole('button', { name: 'Paste', exact: true }).click();
}
test('[LINK-UI-001, LINK-UI-002, LINK-UI-004, LINK-UI-005, LINK-RESOLVE-002, LINK-RESOLVE-003, LINK-RESOLVE-004, LINK-ERROR-001, LINK-ERROR-002, LINK-DOC-004, LINK-DOC-005] copy, watch across tabs, keep the cache, break and round-trip through Word', async ({
  page: a,
  context,
}, info) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await newDocument(a);
  await a.getByRole('tab', { name: 'Document 1' }).click({ button: 'right' });
  await a.getByRole('menuitem', { name: 'Rename' }).click();
  await a.getByRole('textbox', { name: 'Document name' }).fill('Q3 report');
  await a.keyboard.press('Enter');
  await text(a).focus();
  await a.keyboard.type('Quarterly sales');
  await a.keyboard.press('Shift+Home');
  await a.getByRole('tab', { name: 'Insert', exact: true }).click();
  await button(a, 'Bookmarks').click();
  await a.getByRole('menuitem', { name: 'New Bookmark' }).click();
  await a.getByLabel('Bookmark name').fill('Sales');
  await button(a, 'Add').click();
  await text(a).focus();
  await a.keyboard.press('End');
  await a.keyboard.press('Shift+Home');
  await a.keyboard.press('ContextMenu');
  await item(a, 'Copy Link').click();
  await expect.poll(() => a.evaluate(() => navigator.clipboard.readText())).toContain('?at=');
  const reference = await a.evaluate(async () => {
    const type = 'web application/x-usual-office-link';
    const copied = (await navigator.clipboard.read()).find((i) => i.types.includes(type));
    return copied && JSON.parse(await (await copied.getType(type)).text());
  });
  expect(reference).toMatchObject({
    file: a.url().split('/').at(-2),
    part: a.url().split('/').at(-1),
    shown: "'Q3 report'#Sales",
  });
  const b = await context.newPage();
  await b.goto(a.url());
  await newTab(b);
  await pasteLink(b);
  const link = text(b).locator('[data-doc-object="link"]');
  await expect(link).toHaveText('Quarterly sales');
  await text(b).focus();
  await b.keyboard.press('ControlOrMeta+z');
  await expect(link).toHaveCount(0);
  await b.keyboard.press('ControlOrMeta+v');
  await expect(text(b)).toContainText('Quarterly sales');
  await expect(link).toHaveCount(0);
  await button(b, 'Paste Options').click();
  await item(b, 'Paste Link').click();
  await expect(link).toHaveText('Quarterly sales');
  await shot(b, 'inline-link');
  await button(b, 'File').click();
  await item(b, 'Info').click();
  await item(b, 'Edit Links to Files').click();
  const links = b.getByRole('dialog', { name: 'Edit Links to Files' });
  await expect(links).toContainText("'Q3 report'#Sales");
  await shot(b, 'edit-links');
  await links.getByRole('button', { name: 'Close', exact: true }).last().click();
  await button(b, 'Editing').click();
  await b.getByRole('menuitemradio', { name: 'Reviewing', exact: true }).click();
  await a.bringToFront();
  await text(a).focus();
  await a.keyboard.press('End');
  for (let i = 0; i < 'sales'.length; i++) await a.keyboard.press('ArrowLeft');
  await a.keyboard.type('net ');
  await expect(a.getByText('Saved to this device', { exact: true }).first()).toBeVisible();
  await expect(link).toHaveText('Quarterly net sales', { timeout: 1000 });
  await b.bringToFront();
  await expect.poll(() => savedContent(b)).toContain('Quarterly net sales');
  expect(await savedContent(b)).not.toMatch(/"(?:inserted|deleted)"\s*:/);
  await button(b, 'Reviewing').click();
  await b.getByRole('menuitemradio', { name: 'Editing', exact: true }).click();
  await text(b).focus();
  await b.keyboard.press('ControlOrMeta+z');
  await expect(link).toHaveCount(0);
  await b.keyboard.press('ControlOrMeta+Shift+z');
  await expect(link).toHaveText('Quarterly net sales');
  const checked = async () =>
    JSON.parse(await savedContent(b)).doc.blocks[0].runs[0].object.checked as number;
  await expect.poll(() => savedContent(b)).toContain('Quarterly net sales');
  const lastCheck = await checked();
  await link.focus();
  await b.keyboard.press('F9');
  await expect.poll(checked).toBeGreaterThan(lastCheck);
  await text(b).focus();
  await b.keyboard.press('ControlOrMeta+z');
  await expect.poll(checked).toBe(lastCheck);
  await button(b, 'File').click();
  await item(b, 'Export').click();
  await item(b, 'This Document').click();
  const download = b.waitForEvent('download');
  await item(b, 'Download as Word Document (.docx)').click();
  const path = info.outputPath('Linked.docx');
  await (await download).saveAs(path);
  const imported = await context.newPage();
  await imported.goto('/');
  await imported.getByLabel('Import Word document').setInputFiles(path);
  // The copy checks its link's source when it opens, and may mark it ⚠ before or after this
  // looks: the text is what came through Word.
  await expect(text(imported).locator('[data-doc-object="link"]')).toContainText(
    'Quarterly net sales',
  );
  await imported.close();
  await a.bringToFront();
  await button(a, 'Bookmarks').click();
  await a.getByRole('menuitem', { name: 'New Bookmark' }).click();
  await a.getByLabel('Bookmark name').fill('Sales');
  await button(a, 'Delete').click();
  await expect(link).toHaveAttribute('data-error', 'missingAddress');
  await expect(link).toContainText('Quarterly net sales');
  await link.hover();
  await expect(link).toHaveAttribute('title', 'Sales is no longer in Q3 report.');
  await shot(b, 'link-error');
  await a.getByRole('tab', { name: 'Q3 report' }).click({ button: 'right' });
  await item(a, 'Delete').click();
  await a.getByRole('dialog').getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(link).toHaveAttribute('data-error', 'missingFile');
  await b.bringToFront();
  await link.click({ button: 'right' });
  await item(b, 'Break Link').click();
  await expect(link).toHaveCount(0);
  await expect(text(b)).toContainText('Quarterly net sales');
  await text(b).focus();
  await b.keyboard.press('ControlOrMeta+z');
  await expect(link).toHaveAttribute('data-error', 'missingFile');
});
test('[LINK-ANCHOR-001, LINK-ANCHOR-002, LINK-DOC-002, LINK-UI-003, LINK-VALUE-002] insert a table and update its cells as one block', async ({
  page: a,
  context,
}) => {
  await openFixture(
    a,
    'Sales ledger',
    JSON.stringify({
      version: 1,
      doc: {
        page: { width: 612, height: 792, margins: { top: 72, right: 72, bottom: 72, left: 72 } },
        blocks: [
          { kind: 'paragraph', id: 'p1', style: 'Normal' },
          {
            kind: 'table',
            id: 't1',
            title: 'Sales by region',
            columns: [130, 130],
            rows: [
              ['Region', 'Sales'],
              ['East', '120'],
            ].map((cells, i) => ({
              id: 'r' + i,
              header: i === 0,
              cells: cells.map((v, j) => ({
                id: 'c' + i + j,
                paragraphs: [{ id: 'p' + i + j, style: 'Normal', runs: [{ text: v }] }],
              })),
            })),
          },
        ],
      },
    }),
  );
  const b = await context.newPage();
  await b.goto(a.url());
  await newTab(b);
  await b.getByRole('tab', { name: 'Insert', exact: true }).click();
  await button(b, 'Link options').click();
  await b.getByRole('menuitem', { name: 'Linked Content…' }).click();
  const dialog = b.getByRole('dialog', { name: 'Linked Content' });
  await expect(dialog.getByLabel('Preview')).toContainText('East');
  await dialog.getByRole('button', { name: 'Insert', exact: true }).click();
  const table = b.getByRole('table', { name: 'Linked table' });
  await expect(table.getByRole('cell', { name: '120' })).toBeVisible();
  await table.click();
  await b.getByRole('tab', { name: 'Table Design', exact: true }).click();
  await b.getByRole('radio', { name: 'Grid Table 4 - Accent 1', exact: true }).click();
  await expect(table.getByRole('columnheader').first()).toHaveCSS(
    'background-color',
    'rgb(68, 114, 196)',
  );
  await shot(b, 'linked-table');
  await a.bringToFront();
  await a.getByRole('cell', { name: '120' }).click();
  await a.keyboard.press('End');
  await a.keyboard.type('0');
  await expect(table.getByRole('cell', { name: '1200' })).toBeVisible();
});

test('[LINK-RESOLVE-002, LINK-RESOLVE-003, LINK-RESOLVE-004] offscreen updates are manual and undoable, and Viewing only displays live values', async ({
  page: source,
  context,
}) => {
  await newDocument(source);
  await source.keyboard.type('Live');
  await expect(source.getByText('Saved to this device', { exact: true }).first()).toBeVisible();
  const sourceId = source.url().split('/').at(-1);
  const p = await context.newPage();
  const state = {
    kind: 'link',
    link: {
      file: source.url().split('/').at(-2),
      part: sourceId,
      at: { anchor: 'p1' },
      shown: 'Source#p1',
    },
    cached: { type: 'text', paragraphs: [{ text: 'Earlier' }] },
    checked: 1,
  };
  await openFixture(
    p,
    'Consumer',
    JSON.stringify({
      version: 1,
      doc: {
        page: { width: 612, height: 792, margins: { top: 72, right: 72, bottom: 72, left: 72 } },
        blocks: [
          { kind: 'paragraph', id: 'p1', style: 'Normal', runs: [{ text: 'Cover' }] },
          {
            kind: 'paragraph',
            id: 'p2',
            style: 'Normal',
            pageBreakBefore: true,
            runs: [{ text: '\uFFFC', object: state }],
          },
        ],
      },
    }),
    source.url(),
  );
  const link = text(p).locator('[data-doc-object="link"]');
  await expect(link).toHaveText('Earlier');
  await expect(link).not.toBeInViewport();
  await button(p, 'File').click();
  await item(p, 'Info').click();
  await item(p, 'Edit Links to Files').click();
  const dialog = p.getByRole('dialog', { name: 'Edit Links to Files' });
  await expect(dialog).toContainText('Out of date');
  await dialog.getByRole('button', { name: 'Update Now' }).click();
  await expect(link).toHaveText('Live');
  await dialog.getByRole('button', { name: 'Close', exact: true }).last().click();
  await text(p).focus();
  await p.keyboard.press('ControlOrMeta+z');
  await expect(link).toHaveText('Earlier');
  await button(p, 'Editing').click();
  await p.getByRole('menuitemradio', { name: 'Viewing', exact: true }).click();
  await link.scrollIntoViewIfNeeded();
  await expect(link).toHaveText('Live');
  // The undo is folded into the record a frame after it is accepted (CHANGE-LOG-006); Viewing
  // commits nothing, so the workbook opened again still has the earlier value.
  await expect.poll(() => savedContent(p)).toContain('Earlier');
  await p.reload();
  await expect(link).toHaveText('Earlier');
});
