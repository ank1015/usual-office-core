import {
  Document as LocalDocument,
  type Doc,
  type Paragraph,
  type FormatRevision,
} from '@usual-office/core';
import { DocIndex } from '../model.ts';
import { allParagraphs } from '../parts/indexes.ts';

/** Keep live text offsets for selection while displaying the earlier run properties. */
export function previousFormat<T extends { formatted?: FormatRevision[] }>(value: T): T {
  if (!value.formatted?.length) return value;
  const previous = { ...value };
  for (const change of value.formatted.toReversed()) {
    for (const [key, earlier] of Object.entries(change.before)) {
      if (earlier == null) Reflect.deleteProperty(previous, key);
      else Reflect.set(previous, key, earlier);
    }
  }
  return previous;
}

export function originalView(model: LocalDocument, live: DocIndex) {
  using copy = LocalDocument.fromJson(model.toJson());
  copy.apply({ type: 'rejectSuggestions' });
  const original = copy.view();
  const all = allParagraphs(live);
  const prior = allParagraphs(new DocIndex(original));
  function paragraph(p: Paragraph, next: Paragraph | undefined): Paragraph {
    const current = all.paragraph(p.id) ?? p;
    const { label: _label, joined: _joined, ...props } = previousFormat(current);
    const label = prior.paragraph(p.id)?.label;
    return { ...props, ...(label && { label }), ...(next?.inserted && { joined: next.inserted }) };
  }
  const paragraphs = (list: Paragraph[]) => list.map((p, i) => paragraph(p, list[i + 1]));
  const doc: Doc = {
    ...live.doc,
    blocks: live.doc.blocks.flatMap((block, i): Doc['blocks'] => {
      if (block.kind === 'paragraph') {
        const next = live.doc.blocks[i + 1];
        return [
          { ...paragraph(block, next?.kind === 'paragraph' ? next : undefined), kind: 'paragraph' },
        ];
      }
      if (block.kind !== 'table') return [block];
      const table = original.blocks.find((b) => b.kind === 'table' && b.id === block.id);
      return table?.kind === 'table'
        ? [
            {
              ...table,
              rows: table.rows.map((r) => ({
                ...r,
                cells: r.cells.map((c) => ({ ...c, paragraphs: paragraphs(c.paragraphs) })),
              })),
            },
          ]
        : [];
    }),
    header: paragraphs(live.doc.header ?? []),
    footer: paragraphs(live.doc.footer ?? []),
    notes: (live.doc.notes ?? []).map((n) => ({ ...n, paragraphs: paragraphs(n.paragraphs) })),
  };
  return new DocIndex(doc);
}
