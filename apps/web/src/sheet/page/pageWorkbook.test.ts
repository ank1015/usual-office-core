// A page's `workbook` across its bridge as it runs: the frame's own script (`bridgeShim` with
// `PAGE_SDK`) evaluated with a window of its own, talking over a real MessageChannel to the app's
// side as PageFrame serves it (`PageHost`, its changes made by `makeChange`), on a real engine.

import { type DataRange, type Op, Workbook } from '@usual-office/core';
import { afterEach, describe, expect, test } from 'vitest';

import { bridgeShim } from '../component/bridge.ts';
import { isPageCall, PAGE_SDK, PageHost, WORKBOOK_CHANGED } from './pageWorkbook.ts';
import { changedBy, makeChange, NOT_ACTING, VIEW_ONLY } from './pageWrites.ts';

type Listener = (event: { data: unknown; ports?: MessagePort[] }) => void;

const open: MessagePort[] = [];
afterEach(() => {
  for (const port of open.splice(0)) port.close();
});

function bookOf(): Workbook {
  const book = Workbook.create();
  const sheet = book.sheets()[0]?.id ?? '';
  book.apply({ type: 'renameSheet', sheet, name: 'Data' });
  const rows = [
    ['Region', 'Sales'],
    ['EU', '1200'],
    ['US', '2000'],
  ];
  rows.forEach((row, r) =>
    row.forEach((input, c) => book.apply({ type: 'setCell', sheet, row: r, col: c, input })),
  );
  book.apply({
    type: 'addStyledTable',
    sheet,
    id: 'table-1',
    range: { startRow: 0, startCol: 0, endRow: 2, endCol: 1 },
    name: 'Sales',
    hasHeader: true,
    style: {},
  });
  return book;
}

/** A page's frame and the app's side of its port, as PageFrame wires them. */
function framed(book: Workbook, who: { viewOnly?: boolean } = {}) {
  const now = { acting: false, viewOnly: who.viewOnly === true };
  const reads: DataRange[] = [];
  const changes: DataRange[][] = [];
  const { port1: port, port2: page } = new MessageChannel();
  open.push(port, page);
  const changed = () => port.postMessage({ kind: WORKBOOK_CHANGED });
  const host = new PageHost((ops) => {
    changes.push(
      makeChange(
        {
          edit: false,
          viewOnly: now.viewOnly,
          acting: now.acting,
          allowed: () => true,
          apply: (made: Op[]) => {
            for (const op of made) book.apply(op);
            return true;
          },
        },
        () => ({ ops, changed: changedBy(ops) }),
      ),
    );
    changed();
  });
  port.addEventListener('message', (event: MessageEvent) => {
    const message: unknown = event.data;
    if (!isPageCall(message)) return;
    try {
      const { value, read } = host.call(
        {
          workbook: book,
          meta: { name: 'Plan', link: '', access: now.viewOnly ? 'view' : 'edit' },
        },
        message.name,
        message.args,
      );
      if (read !== undefined) reads.push(read);
      port.postMessage({ kind: 'response', id: message.id, ok: true, value });
    } catch (error) {
      port.postMessage({
        kind: 'response',
        id: message.id,
        ok: false,
        error: (error as Error).message,
      });
    }
  });
  port.start();

  // The frame: its window, the bridge run in it, then the port given to it.
  const listeners = new Map<string, Listener[]>();
  const window: Record<string, unknown> = {
    addEventListener: (type: string, fn: Listener) =>
      listeners.set(type, [...(listeners.get(type) ?? []), fn]),
  };
  new Function('window', 'globalThis', bridgeShim(undefined, PAGE_SDK))(window, window);
  for (const fn of listeners.get('message') ?? []) {
    fn({ data: { type: 'usual:init' }, ports: [page] });
  }
  /** Runs the page's code, as its script would: its value, or what it threw. */
  const run = (code: string): Promise<unknown> =>
    new Function('workbook', `return (async () => {\n${code}\n})();`)(window['workbook']);
  return { window, run, reads, changes, now, changed };
}

const area = (startRow: number, startCol: number, endRow: number, endCol: number) => ({
  startRow,
  startCol,
  endRow,
  endCol,
});

describe("a page's workbook, over its bridge", () => {
  test('reads values, text, table rows and the used range; the Data pane has what it read', async () => {
    using book = bookOf();
    const sheet = book.sheets()[0]?.id ?? '';
    const { run, reads, window } = framed(book);
    expect(
      await run(`
        const data = workbook.sheet('Data');
        return {
          name: await workbook.name,
          values: await workbook.range('Data!A2:B3').values,
          text: await data.range('B2').text,
          rows: await data.table('Sales').rows,
          used: await data.usedRange.address,
        };
      `),
    ).toEqual({
      name: 'Plan',
      values: [
        ['EU', 1200],
        ['US', 2000],
      ],
      text: [['1200']],
      rows: [
        { Region: 'EU', Sales: 1200 },
        { Region: 'US', Sales: 2000 },
      ],
      used: 'Data!A1:B3',
    });
    // The ranges read, as resolved: the table's whole range for its rows. Not its address.
    expect(reads).toEqual([
      { sheet, range: area(1, 0, 2, 1) },
      { sheet, range: area(1, 1, 1, 1) },
      { sheet, range: area(0, 0, 2, 1) },
    ]);
    // Pages written before still have `usual`.
    expect(Object.keys(window['usual'] as object)).toEqual(
      expect.arrayContaining(['getCell', 'getRange', 'setCells', 'onChange']),
    );
  });

  test("reads a document's text, Markdown and paragraphs (AGENTS-DOCS-009); reads no cells", async () => {
    using book = bookOf();
    book.apply({ type: 'addTab', id: 'doc-1', name: 'Memo', kind: 'doc' });
    book.apply({
      type: 'setDoc',
      sheet: 'doc-1',
      paragraphs: [
        { id: 'a', style: 'Heading 1', runs: [{ text: 'Notes' }] },
        { id: 'b', style: 'Normal', runs: [{ text: 'Sales are ' }, { text: 'up', bold: true }] },
      ],
    });
    const { run, reads } = framed(book);
    expect(
      await run(`
        const memo = workbook.doc('Memo');
        return {
          text: await memo.text,
          markdown: await memo.markdown,
          styles: (await memo.paragraphs).map((p) => p.style),
        };
      `),
    ).toEqual({
      text: 'Notes\nSales are up',
      markdown: '# Notes\n\nSales are **up**',
      styles: ['Heading 1', 'Normal'],
    });
    expect(reads).toEqual([]);
  });

  test('setValues is refused unless the person acts, and then made as one change', async () => {
    using book = bookOf();
    const sheet = book.sheets()[0]?.id ?? '';
    const { run, changes, now } = framed(book);
    await expect(run(`await workbook.range('Data!B2').setValues(5);`)).rejects.toThrow(NOT_ACTING);
    expect(changes).toEqual([]);
    expect(book.readRange(sheet, 'B2').rows[0]?.[0]?.display).toBe('1200');

    now.acting = true;
    await run(`await workbook.range('Data!B2:B3').setValues([[5], [6]]);`);
    expect(await run(`return workbook.range('Data!B2:B3').values;`)).toEqual([[5], [6]]);
    expect(changes).toEqual([[{ sheet, range: area(1, 1, 2, 1) }]]);

    await run(`await workbook.sheet('Data').table('Sales').addRows([['APAC', 900]]);`);
    expect(await run(`return workbook.sheet('Data').table('Sales').rows;`)).toEqual([
      { Region: 'EU', Sales: 5 },
      { Region: 'US', Sales: 6 },
      { Region: 'APAC', Sales: 900 },
    ]);
    expect(changes[1]).toEqual([{ sheet, range: area(3, 0, 3, 1) }]);
  });

  test('a view-only person is refused, acting or not', async () => {
    using book = bookOf();
    const { run, changes, now } = framed(book, { viewOnly: true });
    now.acting = true;
    await expect(run(`await workbook.range('Data!B2').clear();`)).rejects.toThrow(
      'You may only view "Plan"',
    );
    expect(changes).toEqual([]);
    expect(VIEW_ONLY).toBe('You can only view this file');
  });

  test('has only the Page part of the API', async () => {
    using book = bookOf();
    const { run } = framed(book);
    await expect(run(`workbook.sheet('X').range('A1').setFormat({ bold: true });`)).rejects.toThrow(
      'PageRange has no setFormat',
    );
    await expect(run(`workbook.addSheet('X');`)).rejects.toThrow('PageWorkbook has no addSheet');
    await expect(run(`await workbook.sheet('X').range('A1').values;`)).rejects.toThrow(
      'There is no sheet "X". The sheets are: "Data".',
    );
  });

  test('onChange runs after each change to the workbook, by anyone, until stopped', async () => {
    using book = bookOf();
    const { run, now, changed, window } = framed(book);
    const page = window['workbook'] as { onChange(listener: () => void): () => void };
    let calls = 0;
    const stop = page.onChange(() => calls++);
    const seen = (n: number) => expect.poll(() => calls, { timeout: 1000, interval: 5 }).toBe(n);
    // Someone else's change.
    changed();
    await seen(1);
    // The page's own.
    now.acting = true;
    await run(`await workbook.range('Data!A1').setValues('Area');`);
    await seen(2);
    stop();
    changed();
    await run(`await workbook.name;`);
    expect(calls).toBe(2);
  });
});

const set = (row: number, col: number): Op => ({
  type: 'setCell',
  sheet: 's',
  row,
  col,
  input: '1',
});
const typed = (n: number) => Array.from({ length: n }, (_, i) => set(i, 0));

describe('the cells a page workbook change changes', () => {
  test('one rectangle when the cells fill one, the cells else, and what it clears', () => {
    expect(changedBy([set(1, 1), set(1, 2), set(2, 1), set(2, 2)])).toEqual([
      { sheet: 's', range: area(1, 1, 2, 2) },
    ]);
    expect(changedBy([set(0, 0), set(2, 2)])).toEqual([
      { sheet: 's', range: area(0, 0, 0, 0) },
      { sheet: 's', range: area(2, 2, 2, 2) },
    ]);
    expect(
      changedBy([
        { type: 'clearSelection', sheet: 's', ranges: [area(0, 0, 9, 1)], mode: 'contents' },
      ]),
    ).toEqual([{ sheet: 's', range: area(0, 0, 9, 1) }]);
  });

  test('at most 500 cells typed a change; a clear of any size is one', () => {
    expect(changedBy(typed(500))).toHaveLength(1);
    expect(() => changedBy(typed(501))).toThrow(
      'At most 500 cells can be changed at once; this is 501',
    );
    const column = area(0, 0, 1_048_575, 0);
    expect(
      changedBy([{ type: 'clearSelection', sheet: 's', ranges: [column], mode: 'contents' }]),
    ).toEqual([{ sheet: 's', range: column }]);
  });
});
