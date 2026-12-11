import {
  Document as LocalDocument,
  type Doc,
  type DocTable,
  type Paragraph,
  type FormatRevision,
} from '@usual-office/core/docs';
import { DocIndex } from '../model.ts';
import { allParagraphs } from '../parts/indexes.ts';

/** Keep live text offsets for selection while displaying the earlier run properties. */
export function previousFormat<T extends { formatted?: FormatRevision[] }>(value: T): T {
  if (!value.formatted?.length) return value;
  const previous = { ...value };
  for (const change of value.formatted.toReversed()) {
    for (const [key, earlier] of Object.entries(change.before)) {
      if (key === 'finalSection') continue;
      if (earlier == null) Reflect.deleteProperty(previous, key);
      else Reflect.set(previous, key, earlier);
    }
  }
  return previous;
}

export function originalView(model: LocalDocument, live: DocIndex) {
  using copy = LocalDocument.fromCheckpointPacked(model.checkpointPacked(), {
    assets: model.assetStore,
  });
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
  function originalTable(table: DocTable): DocTable {
    return {
      ...table,
      rows: table.rows.map((row) => ({
        ...row,
        cells: row.cells.map((cell) => ({
          ...cell,
          paragraphs: paragraphs(cell.paragraphs),
          ...(cell.tablesBefore && {
            tablesBefore: Object.fromEntries(
              Object.entries(cell.tablesBefore).map(([id, tables]) => [
                id,
                tables.map(originalTable),
              ]),
            ),
          }),
        })),
      })),
    };
  }
  const doc: Doc = {
    ...live.doc,
    page: original.page,
    blocks: live.doc.blocks.flatMap((block, i): Doc['blocks'] => {
      if (block.kind === 'paragraph') {
        const next = live.doc.blocks[i + 1];
        return [
          { ...paragraph(block, next?.kind === 'paragraph' ? next : undefined), kind: 'paragraph' },
        ];
      }
      if (block.kind !== 'table') return [block];
      const table = prior.tables.get(block.id)?.table;
      return table ? [{ ...originalTable(table), kind: 'table' }] : [];
    }),
    header: paragraphs(live.doc.header ?? []),
    footer: paragraphs(live.doc.footer ?? []),
    notes: (live.doc.notes ?? []).map((n) => ({ ...n, paragraphs: paragraphs(n.paragraphs) })),
  };
  return new DocIndex(doc);
}
