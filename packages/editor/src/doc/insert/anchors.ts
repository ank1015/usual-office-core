import { docStateOf } from '../docState.ts';
import { type EditorHost, linkTo } from '../../host.tsx';
import type { DocRange } from '@usual-office/core/docs';
import { lengthOf, runsIn, type DocIndex } from '../model.ts';
import { allParagraphs, partsOf, noteLabel } from '../parts/indexes.ts';

export function resolveAnchor(body: DocIndex, id: string, pieces?: import('../Piece.tsx').Pieces) {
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
      runsIn(p, p.id === from.paragraph ? from.at : 0, p.id === to.paragraph ? to.at : lengthOf(p))
        .map((run) => {
          const object = run.marks.object;
          if (object?.kind === 'reference' || object?.kind === 'sequence') return object.value;
          if (object?.kind === 'note') {
            const note = partsOf(body).notes.get(object.note);
            if (note) return noteLabel(note, body, pieces) ?? '';
          }
          return run.text;
        })
        .join(''),
    )
    .join('\n');
  return { range, text };
}

/** Where an address in `host`'s document goes: a place in it, and a link to there. */
export function destination(host: EditorHost, address: string) {
  const { body, documentId, workbook } = docStateOf(host).view();
  if (!workbook || !body || !documentId || !address.startsWith('#')) return;
  const at = address.slice(1);
  const anchor = resolveAnchor(body, at);
  if (anchor)
    return {
      place: anchor.range.from,
      href: linkTo(host, { book: workbook, id: documentId, at }),
    };
}
