// Two tabs of one browser with the same spreadsheet open edit it live: one holds the order of
// its changes, the other is a device of it (apps/web/src/sync/tabs.ts).

import { type BrowserContext, expect, type Page, test } from '@playwright/test';

import { newSheet } from '../../../spec/acceptance/workbooks.ts';

async function newSpreadsheet(page: Page) {
  await page.goto('/');
  await newSheet(page);
  await expect(page.getByRole('grid', { name: 'Sheet' })).toBeVisible();
}

/** Another tab, with the same spreadsheet open. */
async function sameFile(context: BrowserContext, page: Page) {
  const other = await context.newPage();
  await other.goto(page.url());
  await expect(other.getByRole('grid', { name: 'Sheet' })).toBeVisible();
  return other;
}

function cell(page: Page, address: string) {
  return page.getByRole('gridcell', { name: address, exact: true });
}

async function saved(page: Page) {
  await expect(page.getByRole('status')).toHaveText('All changes saved');
}

async function goTo(page: Page, address: string) {
  await page.getByRole('textbox', { name: 'Name box' }).fill(address);
  await page.keyboard.press('Enter');
}

async function cellMenu(page: Page, address: string, item: string) {
  await cell(page, address).click({ button: 'right' });
  await page
    .getByRole('menu', { name: 'Cell actions' })
    .getByRole('menuitem', { name: item, exact: true })
    .click();
}

test('what is typed in one tab appears in the other', async ({ page, context }) => {
  await newSpreadsheet(page);
  const other = await sameFile(context, page);

  await page.keyboard.type('first\n');
  await expect(cell(other, 'A1')).toHaveText('first');

  await goTo(other, 'B1');
  await other.keyboard.type('=A1&" and second"\n');
  await expect(cell(page, 'B1')).toHaveText('first and second');
  await saved(page);
  await saved(other);

  // Both were kept: the file opens with them.
  await page.reload();
  await expect(cell(page, 'B1')).toHaveText('first and second');
});

test('a row inserted in one tab while a cell is typed in the other', async ({ page, context }) => {
  await newSpreadsheet(page);
  await page.keyboard.type('1\n2\n3\n');
  const other = await sameFile(context, page);
  await expect(cell(other, 'A3')).toHaveText('3');

  // Typing into A3, not entered yet, while the other tab inserts a row above row 2.
  await cell(page, 'A3').click();
  await page.keyboard.type('typed');
  await cellMenu(other, 'A2', 'Insert 1 row above');
  await expect(cell(page, 'A3')).toHaveText('2');
  await page.keyboard.press('Enter');

  // The typing goes into the cell it was typed in, which moved down a row.
  for (const tab of [page, other]) {
    await expect(cell(tab, 'A1')).toHaveText('1');
    await expect(cell(tab, 'A2')).toHaveText('');
    await expect(cell(tab, 'A3')).toHaveText('2');
    await expect(cell(tab, 'A4')).toHaveText('typed');
  }
});

test('undo in one tab undoes only its own change', async ({ page, context }) => {
  await newSpreadsheet(page);
  const other = await sameFile(context, page);

  await page.keyboard.type('mine\n');
  await expect(cell(other, 'A1')).toHaveText('mine');
  await goTo(other, 'B1');
  await other.keyboard.type('theirs\n');
  await expect(cell(page, 'B1')).toHaveText('theirs');
  await cellMenu(other, 'A1', 'Insert 1 row above');
  await expect(cell(page, 'A2')).toHaveText('mine');

  // What this tab typed is taken out where it now is; the other tab's changes stay.
  await page.keyboard.press('ControlOrMeta+z');
  for (const tab of [page, other]) {
    await expect(cell(tab, 'A2')).toHaveText('');
    await expect(cell(tab, 'B2')).toHaveText('theirs');
    await expect(cell(tab, 'A1')).toHaveText('');
  }
  await page.keyboard.press('ControlOrMeta+y');
  await expect(cell(other, 'A2')).toHaveText('mine');
});

test('when the tab holding the order closes, another takes it over', async ({ page, context }) => {
  await newSpreadsheet(page);
  const other = await sameFile(context, page);
  await page.keyboard.type('before\n');
  await expect(cell(other, 'A1')).toHaveText('before');
  await saved(page);
  await page.close();

  // The tab left holds the order now: its changes are saved, and a new tab is its device.
  await goTo(other, 'A2');
  await other.keyboard.type('after\n');
  await saved(other);
  const third = await sameFile(context, other);
  await expect(cell(third, 'A1')).toHaveText('before');
  await expect(cell(third, 'A2')).toHaveText('after');
  await third.keyboard.type('third\n');
  await expect(cell(other, 'A1')).toHaveText('third');
  await saved(third);
});

test('a change from a newer version of the app is not applied: the tab asks to reload', async ({
  page,
  context,
}) => {
  await newSpreadsheet(page);
  const fileId = new URL(page.url()).hash.split('/').pop() ?? '';
  // Another tab running a newer engine, as a device of this one.
  const newer = await context.newPage();
  await newer.goto('/icon.svg');
  await newer.evaluate(async (file) => {
    const channel = new BroadcastChannel(`usual-office:file:${file}`);
    // As `broadcast` in src/sync/tabs.ts: the lint rule takes a channel for a window.
    const post = (wire: unknown) => Reflect.apply(channel.postMessage, channel, [wire]);
    const heard = (kind: string) =>
      new Promise<Record<string, unknown>>((resolve) => {
        const listen = (event: MessageEvent<Record<string, unknown>>) => {
          if (event.data['kind'] !== kind) return;
          channel.removeEventListener('message', listen);
          resolve(event.data);
        };
        channel.addEventListener('message', listen);
      });
    const leader = heard('leader');
    post({ kind: 'who', tab: 'newer' });
    const { tab } = await leader;
    const welcome = heard('server');
    post({
      kind: 'client',
      from: 'newer',
      to: tab,
      message: { type: 'hello', file, seq: 0, engine: '999.0.0' },
    });
    const { message } = (await welcome) as { message: { head: number } };
    post({
      kind: 'client',
      from: 'newer',
      to: tab,
      message: {
        type: 'submit',
        base: message.head,
        envelope: {
          id: 'from-a-newer-engine',
          device: 'newer',
          count: 0,
          time: { unixMs: 1_800_000_000_000, utcOffsetMinutes: 0 },
          author: { id: 'local', name: 'You' },
          engine: '999.0.0',
          ops: [{ type: 'setCell', sheet: 'sheet-1', row: 0, col: 0, input: 'newer' }],
        },
      },
    });
  }, fileId);

  await expect(page.getByRole('alert')).toHaveText(
    'This workbook was changed in a newer version: reload to update',
  );
  await expect(cell(page, 'A1')).toHaveText('');
  await page.getByRole('button', { name: 'reload to update' }).click();
  await expect(page.getByRole('grid', { name: 'Sheet' })).toBeVisible();
  await expect(page.getByRole('alert')).toHaveCount(0);
});

test('a spreadsheet on a server keeps its changes not sent yet, offline', async ({ page }) => {
  await newSpreadsheet(page);
  await saved(page);
  const fileId = new URL(page.url()).hash.split('/').pop() ?? '';
  // Marked as a server's file, as backing it up does; under `vite preview` there is no server.
  await page.evaluate(async (id) => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('usual-office');
      request.addEventListener('success', () => resolve(request.result));
      request.addEventListener('error', () => reject(request.error));
    });
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction('files', 'readwrite');
      const files = tx.objectStore('files');
      const read = files.get(id);
      read.addEventListener('success', () => {
        files.put({ ...read.result, server: { id: 'on-the-server', role: 'owner', seq: 0 } });
      });
      tx.addEventListener('complete', () => resolve());
      tx.addEventListener('error', () => reject(tx.error));
    });
    db.close();
  }, fileId);
  await page.reload();
  await expect(page.getByRole('grid', { name: 'Sheet' })).toBeVisible();

  await page.keyboard.type('not sent\n');
  await saved(page);
  await page.reload();
  await expect(cell(page, 'A1')).toHaveText('not sent');

  // Kept as the device's own change after the order's (none): it is still to be sent.
  const stored = await page.evaluate(async (id) => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('usual-office');
      request.addEventListener('success', () => resolve(request.result));
      request.addEventListener('error', () => reject(request.error));
    });
    const file = await new Promise<{ lastSeq?: number; server: { holds?: number } }>((resolve) => {
      const read = db.transaction('files').objectStore('files').get(id);
      read.addEventListener('success', () => resolve(read.result));
    });
    db.close();
    return { lastSeq: file.lastSeq, holds: file.server.holds };
  }, fileId);
  expect(stored).toEqual({ lastSeq: 1, holds: 0 });
});
