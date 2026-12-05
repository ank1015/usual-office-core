import type { Editor } from '../sheet/editor.tsx';
import { docView } from './docState.ts';
import { deleteRange, type Edit, splitParagraphOps } from './edits.ts';
import { caretAt, type DocIndex, type DocSelection, newParagraphId } from './model.ts';

/** Split at the caret and start the new paragraph on the next page, as one change. */
export function pageBreakEdit(
  index: DocIndex,
  sheet: string,
  selection: DocSelection,
  kind: 'page' | 'column' = 'page',
): Edit | undefined {
  const { start, end } = index.ordered(selection);
  const paragraph = index.paragraph(start.paragraph);
  if (paragraph === undefined || !index.doc.blocks.some((block) => block.id === paragraph.id))
    return undefined;
  const id = newParagraphId(index);
  const ops = deleteRange(index, sheet, start, end);
  ops.push(...splitParagraphOps(sheet, paragraph, start.at, id, kind));
  return { ops, selection: caretAt({ paragraph: id, at: 0 }) };
}

/** The Page Break command, shared by the document ribbon's entry points. */
export function insertPageBreak(
  { sheet, focusGrid }: Pick<Editor, 'sheet' | 'focusGrid'>,
  kind: 'page' | 'column' = 'page',
) {
  const view = docView();
  if (view.sheet !== sheet) return;
  const finder = view.finder;
  const index = finder?.current();
  const at = finder?.selection();
  if (finder === undefined || index === undefined || at === undefined) return;
  const edit = pageBreakEdit(index, sheet, at, kind);
  if (edit !== undefined && finder.perform(edit)) focusGrid();
}
