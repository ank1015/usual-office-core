// The status bar's word count (DOCS-TAB-003): a word is what is between spaces.

import { collapsed, type DocIndex, type DocSelection, textOf } from './model.ts';
import { pageOf, type Pieces } from './Piece.tsx';

/** How many words `text` has: its pieces between spaces (any white space, line ends too). */
export function countWords(text: string): number {
  let words = 0;
  let inWord = false;
  for (const char of text) {
    const space = /\s/.test(char);
    if (!space && !inWord) words++;
    inWord = !space;
  }
  return words;
}

/** What the status bar says: "N words", or "X of N words" while text is selected. */
export function wordStatus(total: number, selected?: number): string {
  const unit = total === 1 ? 'word' : 'words';
  return selected === undefined ? `${total} ${unit}` : `${selected} of ${total} ${unit}`;
}

/** Counts paragraph text without treating the breaks between paragraphs as characters. */
export function countText(paragraphs: Iterable<string>) {
  const count = { words: 0, characters: 0, spaces: 0, paragraphs: 0 };
  for (const text of paragraphs) {
    if (text.length === 0) continue;
    count.paragraphs++;
    count.words += countWords(text);
    for (const character of text) {
      count.characters++;
      if (/\s/.test(character)) count.spaces++;
    }
  }
  return count;
}

export function documentCount(
  index: DocIndex | undefined,
  selection: DocSelection | undefined,
  pages: number,
  layout: Pieces,
) {
  if (
    index === undefined ||
    selection === undefined ||
    collapsed(selection) ||
    !index.has(selection.anchor.paragraph) ||
    !index.has(selection.focus.paragraph)
  ) {
    return { pages, ...countText(index?.paragraphs.map(textOf) ?? []) };
  }
  const fragments = index.pieces(selection).filter(({ from, to }) => from < to);
  const first = fragments[0];
  const last = fragments.at(-1);
  const selectedPages =
    first === undefined || last === undefined
      ? 0
      : pageOf(layout, { paragraph: last.paragraph.id, at: last.to - 1 }) -
        pageOf(layout, { paragraph: first.paragraph.id, at: first.from }) +
        1;
  return {
    pages: selectedPages,
    ...countText(fragments.map(({ paragraph, from, to }) => textOf(paragraph).slice(from, to))),
  };
}
