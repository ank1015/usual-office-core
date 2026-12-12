import type { DocCell, DocRow, DocTable } from '@usual-office/core/docs';
import { type CellPosition, type TableGrid } from './grid.ts';

type Box = { top: number; left: number; bottom: number; right: number; cell: DocCell };
const id = () => crypto.randomUUID();

const axis = (old: number, edges: number[]) =>
  [...new Set([...Array.from({ length: old + 1 }, (_, i) => i), ...edges])].toSorted(
    (a, b) => a - b,
  );

/** Introduce boundaries only where a split needs them. Cells outside the selection
 * continue to span the same physical area, even when a new grid line runs through it. */
export function splitGrid(
  grid: TableGrid,
  selected: CellPosition[],
  cols: number,
  rows: number,
  merge: boolean,
): DocTable {
  const boxes: Box[] = [];
  const targets = new Set(selected);
  function divide(box: Box) {
    const width = (box.right - box.left) / cols,
      height = (box.bottom - box.top) / rows;
    for (let r = 0; r < rows; r++)
      for (let c = 0; c < cols; c++) {
        const { tablesBefore: _nested, paragraphs, ...format } = box.cell;
        const cell =
          r === 0 && c === 0
            ? box.cell
            : {
                ...format,
                id: id(),
                paragraphs: [{ id: id(), style: paragraphs[0]?.style ?? 'Normal' }],
              };
        boxes.push({
          cell,
          top: box.top + r * height,
          bottom: r + 1 === rows ? box.bottom : box.top + (r + 1) * height,
          left: box.left + c * width,
          right: c + 1 === cols ? box.right : box.left + (c + 1) * width,
        });
      }
  }
  for (const p of grid.cells) {
    const box = { cell: p.cell, top: p.row, left: p.col, bottom: p.bottom, right: p.right };
    if (!targets.has(p)) boxes.push(box);
    else if (!merge) divide(box);
  }
  if (merge) {
    const cells = selected.map((p) => p.cell);
    const first = cells[0];
    if (!first) return grid.table;
    const cell = {
      ...first,
      paragraphs: cells.flatMap((c) => c.paragraphs),
      tablesBefore: Object.assign({}, ...cells.map((c) => c.tablesBefore)),
    };
    divide({
      cell,
      left: Math.min(...selected.map((p) => p.col)),
      top: Math.min(...selected.map((p) => p.row)),
      right: Math.max(...selected.map((p) => p.right)),
      bottom: Math.max(...selected.map((p) => p.bottom)),
    });
  }
  const xs = axis(
    grid.table.columns.length,
    boxes.flatMap((b) => [b.left, b.right]),
  );
  const ys = axis(
    grid.table.rows.length,
    boxes.flatMap((b) => [b.top, b.bottom]),
  );
  const columns = xs
    .slice(0, -1)
    .map((x, i) => (grid.table.columns[Math.floor(x)] ?? 0) * ((xs[i + 1] ?? x) - x));
  const result: DocRow[] = ys.slice(0, -1).map((y, i) => {
    const source = grid.table.rows[Math.floor(y)];
    if (!source) throw new RangeError('Row outside the grid');
    return {
      ...source,
      id: Number.isInteger(y) ? source.id : id(),
      ...(source.height && { height: source.height * ((ys[i + 1] ?? y) - y) }),
      cells: [],
    };
  });
  for (const b of boxes.toSorted((a, next) => a.top - next.top || a.left - next.left)) {
    const row = ys.indexOf(b.top),
      span = xs.indexOf(b.right) - xs.indexOf(b.left),
      rowSpan = ys.indexOf(b.bottom) - row;
    const { span: _s, rowSpan: _r, ...cell } = b.cell;
    result[row]?.cells.push({
      ...cell,
      ...(span > 1 && { span }),
      ...(rowSpan > 1 && { rowSpan }),
    });
  }
  return { ...grid.table, columns, rows: result };
}
