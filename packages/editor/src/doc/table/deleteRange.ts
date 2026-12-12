import type { Op } from '@usual-office/core/docs';
import { type DocIndex, lengthOf, type Place } from '../model.ts';

/** A selection starting at the first editable position includes the grid when it continues into body text. */
export function leadingTableInRange(index: DocIndex, start: Place, end: Place) {
  if (start.at !== 0 || index.cells.has(end.paragraph)) return;
  const grid = index.cells.get(start.paragraph)?.grid;
  if (grid && index.parents.has(grid.table.id)) return;
  if (grid?.cells[0]?.cell.paragraphs[0]?.id === start.paragraph) return grid.table.id;
}

/** A range crossing a cell boundary clears the selected cells. Whole body blocks between
 * its ends are removed by ID, so their tables (including merged cells) undo intact. */
export function deleteAcrossCells(index: DocIndex, start: Place, end: Place): Op[] | undefined {
  const first = index.cells.get(start.paragraph);
  const last = index.cells.get(end.paragraph);
  if (first?.position === last?.position) return undefined;
  const ops: Op[] = [];
  const gone = new Set<string>();
  const inRectangle = first && first.grid === last?.grid;
  if (!inRectangle) {
    const body = index.doc.blocks;
    function outer(id: string) {
      let parent = index.parents.get(id);
      while (parent) {
        id = parent.grid.table.id;
        parent = index.parents.get(id);
      }
      return id;
    }
    const from = body.findIndex((b) => b.id === outer(first?.grid.table.id ?? start.paragraph));
    const to = body.findIndex((b) => b.id === outer(last?.grid.table.id ?? end.paragraph));
    for (const b of body.slice(from + 1, to)) gone.add(b.id);
    const leading = leadingTableInRange(index, start, end);
    if (leading) gone.add(leading);
    const tail = last?.grid.cells.at(-1)?.cell.paragraphs.at(-1);
    if (last && tail?.id === end.paragraph && end.at === lengthOf(tail))
      gone.add(last.grid.table.id);
  }
  for (const { paragraph, from, to } of index.pieces({ anchor: start, focus: end })) {
    const cell = index.cells.get(paragraph.id);
    if (gone.has(paragraph.id) || (cell && gone.has(cell.grid.table.id))) continue;
    if (inRectangle && cell?.position.cell.paragraphs[0]?.id !== paragraph.id) {
      gone.add(paragraph.id);
    } else if (to > from) {
      ops.push({ type: 'deleteText', paragraph: paragraph.id, from, to });
    }
  }
  if (gone.size) ops.push({ type: 'removeParagraphs', paragraphs: [...gone] });
  return ops;
}
