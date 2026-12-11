import type { DocTable } from '@usual-office/core/docs';
import type { MeasuredNote } from '../parts/footnoteLayout.ts';
import type { DocIndex } from '../model.ts';
import type { MeasuredParagraph } from '../layout.ts';
import type { ColumnPosition } from '../columns.ts';
import type { PieceAt, Pieces } from '../Piece.tsx';

export function headerCount(table: DocTable) {
  const first = table.rows.findIndex((r) => !r.header);
  return first < 0 ? table.rows.length : first;
}

export function measureRows(
  table: DocTable,
  heights: ReadonlyMap<string, number>,
  notesByRow?: ReadonlyMap<string, MeasuredNote[]>,
): MeasuredParagraph[] {
  const heads = headerCount(table);
  const headerHeight = table.rows.slice(0, heads).reduce((h, r) => h + (heights.get(r.id) ?? 0), 0);
  const measured: MeasuredParagraph[] = table.rows.map((row, i) => ({
    id: row.id,
    before: 0,
    after: 0,
    lines: [heights.get(row.id) ?? 0],
    headerHeight: i >= heads ? headerHeight : 0,
    footnotes: new Map([[0, notesByRow?.get(row.id) ?? []]]),
  }));
  let start = 0;
  let until = Math.min(heads + 1, table.rows.length);
  let height = 0;
  for (const [i, row] of table.rows.entries()) {
    height += heights.get(row.id) ?? 0;
    for (const cell of row.cells) until = Math.max(until, i + (cell.rowSpan ?? 1));
    if (i + 1 >= until) {
      const first = measured[start];
      if (first && start < i) {
        first.keepHeight = height;
        if (notesByRow?.size)
          first.keepNotes = table.rows
            .slice(start, i + 1)
            .flatMap((r) => notesByRow.get(r.id) ?? []);
      }
      start = i + 1;
      height = 0;
    }
  }
  return measured;
}

/** Measure actual table rows once, ignoring the copies at the top of later pages. */
export function tableRowHeights(root: HTMLElement, scale: number) {
  const heights = new Map<string, number>();
  for (const row of root.querySelectorAll<HTMLElement>('tr[data-doc-row]')) {
    const id = row.dataset['docRow'];
    if (id !== undefined) heights.set(id, row.getBoundingClientRect().height / scale);
  }
  return heights;
}

export function locateCellParagraphs(index: DocIndex, pieces: Map<string, PieceAt[]>) {
  function locate(table: DocTable, parent?: PieceAt) {
    for (const row of table.rows) {
      const at = parent ?? pieces.get(row.id)?.[0];
      for (const cell of row.cells) {
        for (const p of cell.paragraphs)
          pieces.set(p.id, [{ ...at, page: at?.page ?? 0, margin: 0, from: 0 }]);
        for (const nested of Object.values(cell.tablesBefore ?? {}).flat()) locate(nested, at);
      }
    }
  }
  for (const block of index.doc.blocks) if (block.kind === 'table') locate(block);
}

export function tablePages(table: DocTable, pieces: Pieces) {
  const groups: (ColumnPosition & {
    page: number;
    start: number;
    end: number;
    margin: number;
    repeat: boolean;
  })[] = [];
  for (const [i, row] of table.rows.entries()) {
    const at = pieces.get(row.id)?.[0];
    const page = at?.page ?? groups.at(-1)?.page ?? 0;
    const last = groups.at(-1);
    if (last?.page === page && last.column === at?.column) last.end = i + 1;
    else
      groups.push({
        ...at,
        page,
        start: i,
        end: i + 1,
        margin: at?.margin ?? 0,
        repeat: !!at?.repeat,
      });
  }
  return groups;
}
