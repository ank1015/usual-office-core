import type { DocRange } from '@usual-office/core';
import { lengthOf, textOf, type DocIndex } from '../model.ts';
import { allParagraphs } from '../parts/indexes.ts';

export function resolveAnchor(body: DocIndex, id: string) {
  const index = allParagraphs(body);
  let range: DocRange | undefined = body.doc.bookmarks?.find((b) => b.id === id)?.range;
  if (!range) {
    const paragraph = index.paragraph(id);
    if (!paragraph) return;
    range = { from: { paragraph: id, at: 0 }, to: { paragraph: id, at: lengthOf(paragraph) } };
  }
  const { from, to } = range;
  if (!index.has(from.paragraph) || !index.has(to.paragraph)) return;
  const text = index.paragraphs
    .slice(index.indexOf(from.paragraph), index.indexOf(to.paragraph) + 1)
    .map((p) =>
      textOf(p).slice(
        p.id === from.paragraph ? from.at : 0,
        p.id === to.paragraph ? to.at : undefined,
      ),
    )
    .join('\n');
  return { range, text };
}
