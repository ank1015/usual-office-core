// Word files (DOCS-FILE-010, 011): a document's tab saved as a .docx, and a .docx opened as a
// model whose one tab is the document it holds. The engine reads and writes the file; this
// names it, and says what was left out.

import {
  CoreError,
  docFromDocx,
  type DocxLeftOut,
  Document as LocalDocument,
} from '@usual-office/core';

export const DOCX_TYPE = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

export function isDocx(name: string) {
  return name.toLowerCase().endsWith('.docx');
}

/** A file's name without `.docx`, as its model is named. */
export function withoutDocx(name: string) {
  return (isDocx(name) ? name.slice(0, -5) : name).trim() || 'Document';
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/**
 * What a .docx had that its document does not, as the app says it: what was left out, then
 * what kept only its text. `undefined` when nothing was.
 */
export function leftOutNote(left: DocxLeftOut): string | undefined {
  const gone = [
    left.pictures > 0 && plural(left.pictures, 'picture', 'pictures'),
    left.equations > 0 && plural(left.equations, 'equation', 'equations'),
    left.notes > 0 && plural(left.notes, 'footnote or endnote', 'footnotes and endnotes'),
    left.comments > 0 && plural(left.comments, 'comment', 'comments'),
    left.headersAndFooters > 0 &&
      plural(left.headersAndFooters, 'header or footer', 'headers and footers'),
    left.breaks > 0 && plural(left.breaks, 'break', 'breaks'),
  ].filter((part) => part !== false);
  const asText = [
    left.tables > 0 && plural(left.tables, 'table', 'tables'),
    left.textBoxes > 0 && plural(left.textBoxes, 'text box', 'text boxes'),
    left.links > 0 && plural(left.links, 'link', 'links'),
    left.trackedChanges > 0 && plural(left.trackedChanges, 'tracked change', 'tracked changes'),
    left.styles > 0 && plural(left.styles, 'paragraph style', 'paragraph styles'),
  ].filter((part) => part !== false);
  const sentences = [
    gone.length > 0 && `Left out: ${gone.join(', ')}.`,
    asText.length > 0 && `Kept as text: ${asText.join(', ')}.`,
  ].filter((part) => part !== false);
  return sentences.length > 0 ? sentences.join(' ') : undefined;
}

/**
 * A .docx as a model's file: one tab, the document, named after the file. `undefined` when
 * it is not a Word file the engine reads.
 */
export function importDocx(
  bytes: Uint8Array,
): { content: string; note: string | undefined } | undefined {
  let read;
  try {
    read = docFromDocx(bytes);
  } catch (error) {
    if (error instanceof CoreError && error.code === 'invalid_docx') return undefined;
    throw error;
  }
  using model = LocalDocument.fromDoc(read.doc, read.comments);
  return { content: model.toJson(), note: leftOutNote(read.leftOut) };
}
