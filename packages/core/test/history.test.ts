import { expect, test } from 'vitest';

import type { CellChange, SummaryItem } from '../src/history.ts';
import { engineVersion, type Envelope, type Op, Workbook } from '../src/index.ts';

const sheet = 'sheet-1';

function envelope(ops: Op[], undo = false): Envelope {
  return {
    id: crypto.randomUUID(),
    device: 'device-1',
    count: 0,
    time: { unixMs: 1_800_000_000_000, utcOffsetMinutes: 0 },
    author: { id: 'ana', name: 'Ana' },
    engine: engineVersion(),
    ops,
    ...(undo ? { undo } : {}),
  };
}

test('a change is applied and said: its cells from what to what, the rest in words', () => {
  using book = Workbook.create();
  book.apply({ type: 'setCell', sheet, row: 0, col: 0, input: '2' });
  const { applied, summary } = book.applyEnvelopeSummarized(
    envelope([
      { type: 'setCell', sheet, row: 0, col: 0, input: '=1+2' },
      {
        type: 'merge',
        sheet,
        range: { startRow: 1, startCol: 1, endRow: 9, endCol: 10 },
        how: 'all',
      },
    ]),
  );
  expect(applied.reverse).toHaveLength(1);
  const cell: CellChange = {
    address: 'A1',
    before: { input: '2', display: '2' },
    after: { input: '=1+2', display: '3' },
  };
  const items: SummaryItem[] = [
    { kind: 'cells', sheet, sheetName: 'Sheet1', range: 'A1', count: 1, cells: [cell] },
    { kind: 'other', sheet, sheetName: 'Sheet1', text: 'Merged Sheet1 B2:K10' },
  ];
  expect(summary.items).toEqual(items);
  expect(summary.touched).toEqual([
    { sheet, range: { startRow: 0, startCol: 0, endRow: 0, endCol: 0 } },
    { sheet, range: { startRow: 1, startCol: 1, endRow: 9, endCol: 10 } },
  ]);
  expect(summary.undo).toBe(false);
  expect(summary.restore).toBe(false);
  // Its undo says it is one.
  const undone = book.applyEnvelopeSummarized(envelope(applied.reverse, true));
  expect(undone.summary.undo).toBe(true);
  expect(book.cells(sheet)[0]?.input).toBe('2');
});

test('an undo is said in its envelope, which keeps it', () => {
  using book = Workbook.create();
  const change = envelope([{ type: 'setCell', sheet, row: 0, col: 0, input: 'x' }], true);
  expect(JSON.parse(JSON.stringify(change))).toMatchObject({ undo: true });
  expect(() => book.applyEnvelope(change)).not.toThrow();
});
