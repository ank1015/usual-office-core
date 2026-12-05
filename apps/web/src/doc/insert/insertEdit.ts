import { docView } from '../docState.ts';
import { type Edit, withPending } from '../edits.ts';
import { collapsed, type DocIndex, type DocSelection, marksAt, samePlace } from '../model.ts';
import { marksForTyping } from './linkEdits.ts';

/** Reads the editing selection too, so a shortcut catches a caret move before selectionchange. */
export function insertTarget() {
  const { finder, sheet } = docView();
  const index = finder?.current();
  const selection = finder?.selection();
  if (finder === undefined || sheet === undefined || index === undefined || selection === undefined)
    return undefined;
  return { finder, sheet, index, selection };
}

export function insertEdit(
  make: (index: DocIndex, sheet: string, at: DocSelection) => Edit | undefined,
) {
  const target = insertTarget();
  if (target === undefined) return false;
  const { finder, index, sheet, selection } = target;
  const edit = make(index, sheet, selection);
  return edit !== undefined && finder.perform(edit);
}

/** Formatting at the insertion point, including marks chosen for the next typed character. */
export function insertionMarks(index: DocIndex, selection: DocSelection) {
  const { start } = index.ordered(selection);
  const paragraph = index.paragraph(start.paragraph);
  if (paragraph === undefined) return {};
  const { pending } = docView();
  const chosen =
    pending !== undefined && collapsed(selection) && samePlace(pending.place, start)
      ? pending.marks
      : undefined;
  return marksForTyping(paragraph, start.at, withPending(marksAt(paragraph, start.at), chosen));
}
