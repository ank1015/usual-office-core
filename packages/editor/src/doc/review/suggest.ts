import type { Suggestion, Document as LocalDocument } from '@usual-office/core/docs';
import type { Edit } from '../edits.ts';
import { caretAt, collapsed, type DocIndex, type DocSelection } from '../model.ts';

export function suggestEdit(book: LocalDocument, edit: Edit, mark: Suggestion): Edit {
  // Entering an untouched page margin materializes its first empty paragraph.
  // Its text is tracked from the first keystroke.
  const [first] = edit.ops;
  if (
    edit.ops.length === 1 &&
    first?.type === 'setDocPart' &&
    first.paragraphs.length === 1 &&
    !first.paragraphs[0]?.runs?.length &&
    !book.view()[first.part]?.length
  )
    return edit;
  const ops = book.suggestEdits(edit.ops, mark);
  // Replacements can retain deleted text and paragraph breaks. Use the physical end
  // of the insertion the engine emitted for the caret after typing or pasting.
  const last = edit.ops.findLast((op) => op.type === 'insertText');
  const inserted = ops.findLast((op) => op.type === 'insertText');
  const focus = edit.selection.focus;
  if (
    inserted &&
    last &&
    last.paragraph === focus.paragraph &&
    last.at + last.text.length === focus.at &&
    edit.selection.anchor.paragraph === focus.paragraph &&
    edit.selection.anchor.at === focus.at
  )
    return {
      ops,
      selection: caretAt({ paragraph: inserted.paragraph, at: inserted.at + inserted.text.length }),
    };
  return { ops, selection: edit.selection };
}

/** A second Delete at the same caret acts on the next surviving character or break. */
export function nextUndeleted(index: DocIndex, selection: DocSelection): DocSelection {
  if (!collapsed(selection)) return selection;
  let { at, paragraph } = selection.focus;
  for (let i = index.indexOf(paragraph); i >= 0 && i < index.paragraphs.length; i++) {
    const p = index.paragraphs[i];
    if (!p) break;
    paragraph = p.id;
    let offset = 0;
    for (const run of p.runs ?? []) {
      offset += run.text.length;
      if (at >= offset) continue;
      if (!run.deleted) return caretAt({ paragraph, at });
      at = offset;
    }
    if (!p.joined || !index.paragraphs[i + 1]) break;
    at = 0;
  }
  return caretAt({ paragraph, at });
}
