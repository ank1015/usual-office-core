import type { Editor } from '../editor/editor.tsx';
import { docView } from './docState.ts';
import { deleteRange, type Edit, splitParagraphOps } from './edits.ts';
import { caretAt, type DocIndex, type DocSelection, newParagraphId } from './model.ts';

/** Split at the caret and start the new paragraph on the next page, as one change. */
export function pageBreakEdit(
  index: DocIndex,
  selection: DocSelection,
  kind: 'page' | 'column' = 'page',
): Edit | undefined {
  const { start, end } = index.ordered(selection);
  const paragraph = index.paragraph(start.paragraph);
  if (paragraph === undefined || !index.doc.blocks.some((block) => block.id === paragraph.id))
    return undefined;
  const id = newParagraphId(index);
  const ops = deleteRange(index, start, end);
  ops.push(...splitParagraphOps(paragraph, start.at, id, kind));
  return { ops, selection: caretAt({ paragraph: id, at: 0 }) };
}

/** The Page Break command, shared by the document ribbon's entry points. */
export function insertPageBreak(
  { documentId, focusEditor }: Pick<Editor, 'documentId' | 'focusEditor'>,
  kind: 'page' | 'column' = 'page',
) {
  const view = docView();
  if (view.documentId !== documentId) return;
  const finder = view.finder;
  const index = finder?.current();
  const at = finder?.selection();
  if (finder === undefined || index === undefined || at === undefined) return;
  const edit = pageBreakEdit(index, at, kind);
  if (edit !== undefined && finder.perform(edit)) focusEditor();
}
