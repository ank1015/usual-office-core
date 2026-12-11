// Pure-JS helper for Word import left-out notes (zero WASM runtime imports so workers stay slim).

import type { DocxLeftOut } from '@usual-office/core/io';

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/**
 * What a .docx had that its document does not, as the app says it: what was left out, then
 * what kept only its text. `undefined` when nothing was.
 */
export function leftOutNote(left: DocxLeftOut): string | undefined {
  const gone = [
    left.pictures > 0 && plural(left.pictures, 'picture', 'pictures'),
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
