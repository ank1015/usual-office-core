import type { SectionStart } from '@usual-office/core/docs';
import { sectionsOf, sectionOf, sectionEdit } from './sections.ts';
import type { Editor } from '../editor/editor.tsx';
import { currentDocState } from './docState.ts';
import { deleteRange, type Edit, splitParagraphOps } from './edits.ts';
import { caretAt, type DocIndex, type DocSelection, newParagraphId } from './model.ts';

export function canInsertBreak(index: DocIndex | undefined, selection: DocSelection | undefined) {
  if (!index || index.container !== undefined || !selection) return false;
  return [selection.anchor, selection.focus].every(
    (place) => index.has(place.paragraph) && !index.cells.has(place.paragraph),
  );
}

/** Split at the caret and start the new paragraph on the next page, as one change. */
export function pageBreakEdit(
  index: DocIndex,
  selection: DocSelection,
  kind: 'page' | 'column' | SectionStart = 'page',
): Edit | undefined {
  if (!canInsertBreak(index, selection)) return undefined;
  const { start, end } = index.ordered(selection);
  const paragraph = index.paragraph(start.paragraph);
  if (paragraph === undefined || !index.doc.blocks.some((block) => block.id === paragraph.id))
    return undefined;
  const id = newParagraphId(index);
  const ops = deleteRange(index, start, end);
  const ordinary = kind === 'page' || kind === 'column';
  ops.push(...splitParagraphOps(paragraph, start.at, id, ordinary ? kind : undefined));
  if (!ordinary) {
    const old = sectionsOf(index.doc)[sectionOf(index.doc, end.paragraph)];
    if (!old) return;
    const { stories: _stories, numberStart: _start, ...shared } = old.page.section ?? {};
    const next = { ...old.page, section: { ...shared, start: kind } };
    ops.push(
      sectionEdit(
        {
          ...old,
          ...(old.end === end.paragraph || old.end === start.paragraph ? { end: id } : {}),
        },
        next,
      ),
    );
    ops.push({
      type: 'setParagraph',
      paragraph: start.paragraph,
      settings: { sectionEnd: old.page },
    });
  }
  return { ops, selection: caretAt({ paragraph: id, at: 0 }) };
}

/** The Page Break command, shared by the document ribbon's entry points. */
export function insertPageBreak(
  { documentId, focusEditor }: Pick<Editor, 'documentId' | 'focusEditor'>,
  kind: 'page' | 'column' | SectionStart = 'page',
) {
  const docState = currentDocState();
  const view = docState.view();
  if (view.documentId !== documentId) return;
  const finder = view.finder;
  const index = finder?.current();
  const at = finder?.selection();
  if (finder === undefined || index === undefined || at === undefined) return;
  const edit = pageBreakEdit(index, at, kind);
  if (
    edit !== undefined &&
    finder.perform(edit, () => insertPageBreak({ documentId, focusEditor }, kind))
  )
    focusEditor();
}
