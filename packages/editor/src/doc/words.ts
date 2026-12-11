// The status bar's word count (DOCS-TAB-003): a word is what is between spaces.

import { collapsed, type DocIndex, type DocSelection, lengthOf, runsIn } from './model.ts';
import { pageOf, type Pieces } from './Piece.tsx';

/** How many words `text` has: its pieces between spaces (any white space, line ends too). */
export function countWords(text: string): number {
  return text.match(/\S+/g)?.length ?? 0;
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

const whole = (paragraph: import('@usual-office/core/docs').Paragraph) => ({
  paragraph,
  from: 0,
  to: lengthOf(paragraph),
});

/** Word Count follows an expanded selection, otherwise the entire body. Note references
 * and drawing anchors occupy model positions but are not printable characters. */
export function documentCount(
  index: DocIndex | undefined,
  selection: DocSelection | undefined,
  pages: number,
  layout: Pieces,
  include = true,
) {
  const selected =
    index &&
    selection &&
    !collapsed(selection) &&
    index.has(selection.anchor.paragraph) &&
    index.has(selection.focus.paragraph);
  const body = selected
    ? index.pieces(selection).filter((s) => s.from < s.to)
    : (index?.paragraphs ?? []).map(whole);
  const first = body[0],
    last = body.at(-1);
  const selectedPages =
    first && last
      ? pageOf(layout, { paragraph: last.paragraph.id, at: last.to - 1 }) -
        pageOf(layout, { paragraph: first.paragraph.id, at: first.from }) +
        1
      : 0;
  const notes = new Set<string>(),
    boxes: { paragraph: string; at: number; text: string[] }[] = [];
  const fragments = [...body];
  const strings: string[] = [];
  const read = (part: ReturnType<typeof whole>) => {
    let text = '';
    for (const run of runsIn(part.paragraph, part.from, part.to)) {
      const object = run.marks.object;
      if (!object) text += run.text;
      else if (object.kind === 'tab') text += '\t';
      else if (object.kind === 'reference' || object.kind === 'sequence') text += object.value;
      else if (include && object.kind === 'shape' && object.story) {
        for (const paragraph of object.story.paragraphs) {
          const fragment = whole(paragraph);
          fragments.push(fragment);
          read(fragment);
        }
      } else if (include && object.kind === 'note') notes.add(object.note);
      else if (include && object.kind === 'shape' && object.paragraphs) {
        boxes.push({ paragraph: part.paragraph.id, at: run.from, text: object.paragraphs });
        strings.push(...object.paragraphs);
      }
    }
    strings.push(text);
  };
  body.forEach(read);
  for (const note of index?.doc.notes ?? []) {
    if (!notes.has(note.id)) continue;
    for (const paragraph of note.paragraphs) {
      const part = whole(paragraph);
      fragments.push(part);
      read(part);
    }
  }
  return {
    counts: { pages: selected ? selectedPages : pages, ...countText(strings) },
    fragments,
    boxes,
  };
}
