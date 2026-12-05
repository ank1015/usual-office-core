import type { Workbook } from '@usual-office/core';
import { copied, paste } from './clipboard.ts';
import type { Edit } from './edits.ts';
import { caretAt, DocIndex, type DocSelection, type Place } from './model.ts';
import { surfaceAt } from './parts/indexes.ts';
import { moveSelection } from './places.ts';
import { clipped, cutSelection, pasteBlocks } from './table/clipboard.ts';
import { insertBlocks, tableEndOp } from './table/blocks.ts';
import { cellCaret } from './table/commands.ts';

/** Plan both halves against the same revision, then commit them as one undoable edit. */
export function dragEdit(
  book: Workbook,
  sheet: string,
  index: DocIndex,
  source: DocSelection,
  target: Place,
  copy: boolean,
  tableId?: string,
): Edit | undefined {
  const { start, end } = index.ordered(source);
  if (
    !index.has(target.paragraph) ||
    (index.compare(target, start) >= 0 && index.compare(target, end) <= 0)
  )
    return;
  if (tableId && index.cells.has(target.paragraph)) return;
  const removed = copy ? [] : cutSelection(index, sheet, source, tableId)?.ops;
  if (!removed) return;
  const dest = moveSelection(index, sheet, caretAt(target), removed);
  using draft = removed.length ? book.forkForTransform() : undefined;
  let after = index;
  if (draft) {
    const trailing = tableEndOp(index.doc, sheet);
    if (trailing) draft.advance(trailing);
    for (const op of removed) draft.advance(op);
    const body = new DocIndex(draft.book.doc(sheet));
    after = surfaceAt(body, dest.focus.paragraph)?.index ?? body;
  }
  const table = tableId && index.tables.get(tableId)?.table;
  if (table && !copy) {
    const ops = insertBlocks(after, dest, sheet, [{ ...table, kind: 'table' }]);
    return ops && { ops: [...removed, ...ops], selection: cellCaret(table.rows[0]?.cells[0]) };
  }
  const blocks = clipped(index, source);
  const inserted = blocks
    ? pasteBlocks(after, sheet, dest, blocks)
    : paste(after, sheet, dest, { paragraphs: copied(index, source), exact: true });
  return inserted && { ops: [...removed, ...inserted.ops], selection: inserted.selection };
}
