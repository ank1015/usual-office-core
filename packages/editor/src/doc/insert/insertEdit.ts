import { currentDocState, type DocState } from '../docState.ts';
import { type Edit, withPending } from '../edits.ts';
import { collapsed, type DocIndex, type DocSelection, marksAt, samePlace } from '../model.ts';
import { marksForTyping } from './linkEdits.ts';

/** Reads the editing selection too, so a shortcut catches a caret move before selectionchange. */
export function insertTarget(docState: DocState = currentDocState()) {
  const { finder, documentId } = docState.view();
  const index = finder?.current();
  const selection = finder?.selection();
  if (
    finder === undefined ||
    documentId === undefined ||
    index === undefined ||
    selection === undefined
  )
    return undefined;
  return { finder, documentId, index, selection };
}

export function insertEdit(
  make: (index: DocIndex, documentId: string, at: DocSelection) => Edit | undefined,
  docState: DocState = currentDocState(),
): boolean {
  const target = insertTarget(docState);
  if (target === undefined) return false;
  const { finder, index, documentId, selection } = target;
  const edit = make(index, documentId, selection);
  return edit !== undefined && finder.perform(edit, () => insertEdit(make, docState));
}

/** Formatting at the insertion point, including marks chosen for the next typed character. */
export function insertionMarks(
  index: DocIndex,
  selection: DocSelection,
  docState: DocState = currentDocState(),
) {
  const { start } = index.ordered(selection);
  const paragraph = index.paragraph(start.paragraph);
  if (paragraph === undefined) return {};
  const { pending } = docState.view();
  const chosen =
    pending !== undefined && collapsed(selection) && samePlace(pending.place, start)
      ? pending.marks
      : undefined;
  return marksForTyping(paragraph, start.at, withPending(marksAt(paragraph, start.at), chosen));
}
