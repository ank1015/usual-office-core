import { expect, test } from 'vitest';
import { Access, CoreError, Workbook } from '../src/sheets.ts';

test('Workbook wrapper fast-path setCell, openCells/watchCells delta patching, Access, and XLSX roundtrip', () => {
  using wb = Workbook.create();
  const s = wb.sheets()[0]?.id ?? '';
  expect(s).not.toBe('');

  // openCells delta patching
  expect(wb.openCells(s)).toEqual([]);
  const rev = wb.apply({ type: 'setCell', sheet: s, row: 0, col: 0, input: '10' }).reverse;
  wb.apply({ type: 'setCell', sheet: s, row: 0, col: 1, input: '=A1*3' });
  const after = wb.openCells(s);
  expect(after.map((c) => c.display)).toEqual(['10', '30']);
  // Unchanged read returns the same cached array reference.
  expect(wb.openCells(s)).toBe(after);

  // watchCells / cellChanges incremental deltas
  wb.watchCells(s);
  expect(wb.cellChanges()).toBe('unchanged');
  wb.apply({ type: 'setCell', sheet: s, row: 0, col: 0, input: '20' });
  const delta = wb.cellChanges();
  expect(typeof delta).toBe('object');
  if (typeof delta === 'object') {
    expect(delta.cells.some((c) => c.row === 0 && c.col === 1 && c.display === '60')).toBe(true);
  }

  // Undo restores previous value.
  wb.apply(rev);
  expect(wb.cell(s, 0, 0)).toBeUndefined();

  // Bounds check on JS boundary throws CoreError.
  expect(() => wb.cell(s, -1, 0)).toThrow(CoreError);

  // Access swap + XLSX export/import roundtrip.
  using accepted = Access.accepted();
  using prev = wb.swapAccess(accepted);
  expect(prev).toBeInstanceOf(Access);

  const { bytes } = wb.toXlsx();
  const { content } = Workbook.readXlsx(bytes);
  using reopened = Workbook.fromJson(content);
  expect(reopened.sheets().length).toBe(1);
});
