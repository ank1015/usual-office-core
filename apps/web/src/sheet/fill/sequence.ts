import type { CellView, Op } from '@usual-office/core/sheets';

import type { Editor } from '../editor.tsx';
import { contains } from '../gridSelection.ts';
import { addMonths, plain } from './series.ts';

export type DateUnit = 'day' | 'weekday' | 'month' | 'year';
export type Sequence = {
  across: boolean;
  kind: 'linear' | 'growth' | 'date';
  unit: DateUnit;
  step: number;
  stop: number | undefined;
};

// Excel's serial calendar starts on a Saturday (serial 0).
const weekend = (serial: number) => ((Math.floor(serial) % 7) + 7) % 7 < 2;

export function sequenceValue(start: number, index: number, settings: Sequence) {
  const delta = index * settings.step;
  if (settings.kind === 'linear') return start + delta;
  if (settings.kind === 'growth') return start * settings.step ** index;
  if (!Number.isSafeInteger(Math.floor(start)) || !Number.isSafeInteger(delta)) return NaN;
  if (settings.unit === 'month' || settings.unit === 'year')
    return addMonths(start, delta * (settings.unit === 'year' ? 12 : 1));
  if (settings.unit === 'day') return start + delta;

  // The fractional time follows the date.
  const direction = Math.sign(delta);
  let days = Math.abs(delta);
  let date = start;
  if (days > 0 && weekend(date)) {
    date += weekend(date + direction) ? 2 * direction : direction;
    days--;
  }
  date += direction * 7 * Math.floor(days / 5);
  if (!Number.isSafeInteger(Math.floor(date + direction * 7))) return NaN;
  for (let remaining = days % 5; remaining > 0;) {
    date += direction;
    if (!weekend(date)) remaining--;
  }
  return date;
}

export function sequenceOps(editor: Editor, settings: Sequence): Op[] {
  const { across, kind, stop } = settings;
  const { sheet, view, selection } = editor;
  const range = selection.last;
  const first = across ? range.startCol : range.startRow;
  const last = across ? range.endCol : range.endRow;
  const along = (cell: CellView) => (across ? cell.col : cell.row);
  const lane = (cell: CellView) => (across ? cell.row : cell.col);
  const seeds = new Map<number, CellView>();
  for (const cell of view.cells) {
    if (!contains(range, cell.row, cell.col) || cell.value.type !== 'number') continue;
    const current = seeds.get(lane(cell));
    if (current === undefined || along(cell) < along(current)) seeds.set(lane(cell), cell);
  }
  const ops: Op[] = [];
  for (const seed of seeds.values()) {
    if (seed.value.type !== 'number') continue;
    const start = seed.value.value;
    const next = sequenceValue(start, 1, settings);
    const ascending = next >= start;
    const extend = last === first && stop !== undefined;
    const end = extend ? (across ? view.layout.columnCount : view.layout.rowCount) - 1 : last;
    if (extend && next === start) continue;
    const numberFormat =
      kind === 'date'
        ? (view.formats.at(seed.row, seed.col)?.numberFormat ?? ({ kind: 'date' } as const))
        : undefined;
    let previous = start;
    let position = along(seed) + 1;
    for (; position <= end; position++) {
      const number = sequenceValue(start, position - along(seed), settings);
      if (
        !Number.isFinite(number) ||
        (stop !== undefined && (ascending ? number > stop : number < stop))
      )
        break;
      if (extend && number === previous) break;
      previous = number;
      const row = across ? seed.row : position;
      const col = across ? position : seed.col;
      ops.push({ type: 'setCell', sheet, row, col, input: plain(number) });
    }
    if (numberFormat !== undefined && position > along(seed) + 1) {
      ops.push({
        type: 'setFormat',
        sheet,
        range: {
          startRow: across ? seed.row : seed.row + 1,
          endRow: across ? seed.row : position - 1,
          startCol: across ? seed.col + 1 : seed.col,
          endCol: across ? position - 1 : seed.col,
        },
        format: { numberFormat },
      });
    }
  }
  return ops;
}
