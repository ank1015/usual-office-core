import { Document as LocalDocument, type Op, type DrawingAnchor } from '@usual-office/core/docs';
import { pictureSelection } from './picture/edits.ts';
import { copied, paste } from './clipboard.ts';
import type { Edit } from './edits.ts';
import { caretAt, DocIndex, lengthOf, runsIn, type DocSelection, type Place } from './model.ts';
import { surfaceAt } from './parts/indexes.ts';
import { moveSelection } from './places.ts';
import { clipped, cutSelection, pasteBlocks } from './table/clipboard.ts';
import { insertBlocks, removeTable, tableEndOp } from './table/blocks.ts';
import { cellCaret } from './table/commands.ts';

/** Plan both halves against the same revision, then commit them as one undoable edit. */
export function dragEdit(
  book: LocalDocument,
  documentId: string,
  index: DocIndex,
  source: DocSelection,
  target: Place,
  copy: boolean,
  tableId?: string,
  anchor?: DrawingAnchor,
): Edit | undefined {
  const { start, end } = index.ordered(source);
  if (anchor && index.has(target.paragraph)) {
    const p = index.paragraph(start.paragraph);
    const marks = p && runsIn(p, start.at, start.at + 1)[0]?.marks;
    const picture = marks?.object;
    if (picture?.kind !== 'picture') return;
    const object = { ...picture, anchor };
    if (!copy && start.paragraph === target.paragraph) {
      return {
        ops: [
          {
            type: 'formatText',
            paragraph: start.paragraph,
            from: start.at,
            to: end.at,
            marks: { drawing: object },
          },
        ],
        selection: pictureSelection(start),
      };
    }
    const removed: Op[] = copy
      ? []
      : [{ type: 'deleteText', paragraph: start.paragraph, from: start.at, to: end.at }];
    const dest = moveSelection(index, caretAt(target), removed).focus;
    return {
      ops: [
        ...removed,
        { type: 'insertText', ...dest, text: '\uFFFC', marks: { ...marks, object } },
      ],
      selection: pictureSelection(dest),
    };
  }
  if (
    !index.has(target.paragraph) ||
    (index.compare(target, start) >= 0 && index.compare(target, end) <= 0)
  )
    return;
  if (tableId && index.cells.has(target.paragraph)) return;
  const removed = copy
    ? []
    : (tableId ? removeTable(index, tableId) : cutSelection(index, source))?.ops;
  if (!removed) return;
  const dest = moveSelection(index, caretAt(target), removed);
  using draft = removed.length
    ? LocalDocument.fromCheckpointPacked(book.checkpointPacked(), { assets: book.assetStore })
    : undefined;
  let after = index;
  if (draft) {
    const trailing = tableEndOp(index.doc);
    if (trailing) draft.apply(trailing);
    draft.apply(removed);
    const body = new DocIndex(draft.view());
    after = surfaceAt(body, dest.focus.paragraph)?.index ?? body;
    const emptied = after.paragraph(start.paragraph);
    const hadText = index.paragraph(start.paragraph)?.runs?.some((run) => !run.object);
    const cell = after.cells.get(start.paragraph)?.position.cell;
    const siblings = cell?.paragraphs ?? (after.container ? after.paragraphs : after.doc.blocks);
    if (
      !tableId &&
      !source.cells &&
      hadText &&
      emptied &&
      lengthOf(emptied) === 0 &&
      dest.focus.paragraph !== emptied.id &&
      siblings.some((sibling) => sibling.id !== emptied.id && after.has(sibling.id))
    ) {
      const remove: Op = { type: 'removeParagraphs', paragraphs: [emptied.id] };
      draft.apply(remove);
      removed.push(remove);
      const updated = new DocIndex(draft.view());
      after = surfaceAt(updated, dest.focus.paragraph)?.index ?? updated;
    }
  }
  const table = tableId && index.tables.get(tableId)?.table;
  if (table && !copy) {
    const ops = insertBlocks(after, dest, [{ ...table, kind: 'table' }]);
    return ops && { ops: [...removed, ...ops], selection: cellCaret(table.rows[0]?.cells[0]) };
  }
  const blocks = clipped(index, source);
  const inserted = blocks
    ? pasteBlocks(after, dest, blocks)
    : paste(
        after,
        documentId,
        dest,
        { paragraphs: copied(index, source), exact: true },
        false,
        !copy,
      );
  return inserted && { ops: [...removed, ...inserted.ops], selection: inserted.selection };
}
