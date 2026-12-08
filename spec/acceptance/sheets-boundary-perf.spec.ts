// What crosses between the Sheets engine and the app on the large workbook (`.notes`' SHEETPERF,
// boundary metrics): wasm calls, bytes each way and serde time per keystroke, cell commit, save
// and scroll step; what each edit stores, and what of it would travel to a collaborator; and
// the time from route change to the first painted cells.
//
//   sh packages/core/test/build-sheets-boundary-perf.sh
//   PERF=1 CI=1 PREVIEW_PORT=4465 pnpm playwright test spec/acceptance/sheets-boundary-perf.spec.ts
//
// Each line of output is one JSON record; PERF_LOG appends them to a file as well.
import { appendFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { newDocument } from './doc-fixtures.ts';
import { sheetPerfWorkbook } from './sheet-perf-fixture.ts';

test.use({ trace: 'off' });
test.skip(process.env['PERF'] !== '1', 'Build the opt-in boundary profiler first');
test.describe.configure({ mode: 'serial', timeout: 1_800_000 });

type Sample = { method: string; input: number; output: number; elapsed: number; serde: number };
type Write = { store: string; key: string; bytes: number };
declare global {
  interface Window {
    storeWrites: Write[];
  }
}

/** Counts what the page writes to IndexedDB and localStorage, by the size of its values. */
function watchWrites() {
  window.storeWrites = [];
  const size = (value: unknown): number => {
    if (typeof value === 'string') return new TextEncoder().encode(value).length;
    if (typeof value === 'number') return 8;
    if (typeof value === 'boolean' || value === null || value === undefined) return 1;
    if (value instanceof Blob) return value.size;
    if (ArrayBuffer.isView(value)) return value.byteLength;
    if (Array.isArray(value)) return value.reduce((n: number, v) => n + size(v), 0);
    if (typeof value === 'object')
      return Object.entries(value).reduce((n, [k, v]) => n + k.length + size(v), 0);
    return 0;
  };
  for (const method of ['put', 'add'] as const) {
    const original = IDBObjectStore.prototype[method];
    IDBObjectStore.prototype[method] = function (this: IDBObjectStore, value: unknown, key) {
      const id = (value as { id?: unknown } | null)?.id;
      window.storeWrites.push({ store: this.name, key: String(id ?? key), bytes: size(value) });
      return original.call(this, value, key);
    } as IDBObjectStore['put'];
  }
  const setItem = Storage.prototype.setItem;
  Storage.prototype.setItem = function (this: Storage, key: string, value: string) {
    window.storeWrites.push({ store: 'localStorage', key, bytes: size(value) });
    setItem.call(this, key, value);
  };
}

const frames = (page: Page, n = 2) =>
  page.evaluate(async (count) => {
    for (let i = 0; i < count; i++) await new Promise(requestAnimationFrame);
  }, n);

async function take(page: Page) {
  return page.evaluate(() => ({
    samples: (globalThis.boundarySamples ?? []).splice(0),
    writes: window.storeWrites.splice(0),
  }));
}

function totals(action: string, samples: Sample[], writes: Write[] = [], extra = {}) {
  const counts: Record<string, number> = {};
  const slow: Record<string, number> = {};
  for (const s of samples) {
    counts[s.method] = (counts[s.method] ?? 0) + 1;
    if (s.elapsed >= 1) slow[s.method] = +((slow[s.method] ?? 0) + s.elapsed).toFixed(1);
  }
  const sum = (key: keyof Omit<Sample, 'method'>) =>
    +samples.reduce((n, s) => n + s[key], 0).toFixed(2);
  const stored = (match: (w: Write) => boolean) =>
    writes.filter(match).reduce((n, w) => n + w.bytes, 0);
  const record = {
    action,
    calls: samples.length,
    counts,
    slow,
    in: sum('input'),
    out: sum('output'),
    ms: sum('elapsed'),
    serde: sum('serde'),
    written: stored(() => true),
    // The edit as it is queued: its operations and history entries, what a collaborator needs.
    op: stored((w) => w.key.includes('/edits/') && w.store !== 'localStorage'),
    snapshot: stored((w) => w.key.endsWith('/sheets')),
    ...extra,
  };
  const line = JSON.stringify(record);
  process.stdout.write(line + '\n');
  if (process.env['PERF_LOG']) appendFileSync(process.env['PERF_LOG'], line + '\n');
  return record;
}

/** Stores the generated workbook as a new one's grid record, built in the page. */
async function storeLarge(page: Page) {
  await newDocument(page);
  const book = page.url().split('#/book/')[1]?.split('/')[0];
  if (!book) throw new Error('Workbook did not open');
  const tab = await page.evaluate(
    async ({ id, build }) => {
      // oxlint-disable-next-line no-new-func -- the fixture builder, sent as its source
      const content = (new Function(`return (${build})`)() as (size: string) => string)('large');
      const sheets = (JSON.parse(content) as { sheets: { id: string; name: string }[] }).sheets;
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const req = indexedDB.open('usual-office-documents', 1);
        req.addEventListener('success', () => resolve(req.result));
        req.addEventListener('error', () => reject(req.error));
      });
      const tx = db.transaction('documents', 'readwrite');
      const store = tx.objectStore('documents');
      const common = { book: id, bookName: 'Large', createdAt: 1, updatedAt: 1, lastOpenedAt: 1 };
      // Written as a workbook saved before the log: its book is worked out from these records
      // when it opens (spec/changes CHANGE-LOG-009).
      store.delete(id + '/book');
      store.add({ ...common, id: id + '/sheets', kind: 'sheets', name: '', tab: -1, content });
      const ids = sheets.map((sheet, i) => {
        const record = crypto.randomUUID();
        store.add({
          ...common,
          name: sheet.name,
          sheet: sheet.id,
          id: record,
          kind: 'sheet',
          tab: i + 1,
          content: '',
        });
        return record;
      });
      await new Promise<void>((resolve, reject) => {
        tx.addEventListener('complete', () => resolve());
        tx.addEventListener('abort', () => reject(tx.error));
      });
      db.close();
      return ids[0];
    },
    { id: book, build: sheetPerfWorkbook.toString() },
  );
  return `#/book/${book}/${tab}`;
}

const status = (page: Page) => page.getByRole('status').filter({ hasText: /Sav|saved/ });
/** Waits for the save to end, saved or not (main could not store the large workbook). */
async function saved(page: Page) {
  await expect(status(page)).not.toHaveText('Saving…', { timeout: 300_000 });
  return status(page).textContent();
}

test('boundary on the large workbook', async ({ page }) => {
  await page.addInitScript(watchWrites);
  const route = await storeLarge(page);
  // Open it once to warm the app, then measure opening it from the workspace.
  await page.getByRole('link', { name: 'Back to the workspace' }).click();
  const cell = (label: string) =>
    page.locator(`.grid [role="gridcell"][aria-label="${label}"]`).first();
  for (let run = 0; run < 2; run++) {
    await take(page);
    const ms = await page.evaluate(async (hash) => {
      const start = performance.now();
      location.hash = hash;
      do await new Promise(requestAnimationFrame);
      while (
        !document.querySelector('.grid [role="gridcell"][aria-label="B1"]')?.textContent?.trim()
      );
      await new Promise(requestAnimationFrame);
      return performance.now() - start;
    }, route);
    const { samples, writes } = await take(page);
    totals(run ? 'open' : 'open (first)', samples, writes, { firstPaint: +ms.toFixed(1) });
    await expect(cell('B1')).toHaveText('Field1');
    if (!run) {
      await page.getByRole('link', { name: 'Back to the workspace' }).click();
      await expect(page.locator('.grid')).toHaveCount(0);
    }
  }
  const input = page.getByRole('textbox', { name: 'Cell input' });
  const nameBox = page.getByRole('textbox', { name: 'Name box', exact: true });
  async function go(address: string) {
    await nameBox.fill(address);
    await nameBox.press('Enter');
    await expect(input).toBeFocused();
    await frames(page);
    await saved(page);
    await take(page);
  }

  // Keystrokes in a value cell: the first starts the edit, the next ones only type.
  for (const [label, address] of [
    ['value', 'B40'],
    ['chain head', 'A2'],
  ] as const) {
    for (let n = 0; n < 5; n++) {
      await go(address);
      for (const [i, key] of ['1', '2', String(n)].entries()) {
        await page.keyboard.press(key);
        await frames(page);
        const { samples, writes } = await take(page);
        totals(i ? 'keystroke' : 'first keystroke', samples, writes, { cell: label });
      }
      // The commit, to the frame after it paints; then its save, to "Saved".
      await page.keyboard.press('Enter');
      await frames(page);
      const commit = await take(page);
      totals('commit', commit.samples, commit.writes, { cell: label });
      const result = await saved(page);
      await frames(page);
      const save = await take(page);
      totals('save', save.samples, save.writes, { cell: label, status: result });
    }
  }

  // A burst of five commits down a column, typed at once: what the saves write for them all.
  for (let n = 0; n < 3; n++) {
    await go('C50');
    for (let i = 0; i < 5; i++) {
      await page.keyboard.type(`${n}${i}7`);
      await page.keyboard.press('Enter');
      await frames(page, 1);
    }
    const result = await saved(page);
    const burst = await take(page);
    totals('burst of 5 commits', burst.samples, burst.writes, { status: result });
  }

  // Scrolling: a wheel step of three rows, then a page down, from row 40,000.
  await go('A40000');
  const grid = page.locator('.grid').first();
  const box = await grid.boundingBox();
  if (!box) throw new Error('No grid');
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  for (let n = 0; n < 10; n++) {
    await page.mouse.wheel(0, 60);
    await frames(page, 3);
    const { samples } = await take(page);
    totals('scroll step', samples, [], {
      bytes: samples.filter((s) => s.method === 'conditionalFormats').map((s) => s.output),
    });
  }
  for (let n = 0; n < 5; n++) {
    await page.keyboard.press('PageDown');
    await frames(page, 3);
    const { samples } = await take(page);
    totals('page down', samples);
  }
});
