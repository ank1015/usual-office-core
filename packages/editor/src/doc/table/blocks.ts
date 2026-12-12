import { cellBlocks } from './grid.ts';
import type { Doc, DocBlock, Op, Paragraph } from '@usual-office/core/docs';
import { deleteRange, splitParagraphOps, type Edit } from '../edits.ts';
import { caretAt, type DocIndex, type DocSelection, lengthOf } from '../model.ts';

type Insertable = DocBlock | Paragraph;

export function insertBlocks(index: DocIndex, selection: DocSelection, blocks: Insertable[]) {
  return blockInsertion(
    index,
    selection,
    blocks,
    index.cells.has(selection.focus.paragraph) ? 'after' : 'before',
  )?.ops;
}

/** Insert at the range and leave a writing position immediately after the blocks. */
export function blockInsertion(
  index: DocIndex,
  selection: DocSelection,
  blocks: Insertable[],
  emptyParagraph: 'before' | 'after',
): Edit | undefined {
  const { start, end } = index.ordered(selection);
  const cell = index.cells.get(start.paragraph)?.position.cell;
  const body = cell ? cellBlocks(cell) : index.doc.blocks;
  const pos = body.findIndex((b) => b.id === start.paragraph);
  const paragraph = body[pos];
  const last = body.findIndex((b) => b.id === end.paragraph);
  const endParagraph = body[last];
  if (paragraph?.kind !== 'paragraph' || endParagraph?.kind !== 'paragraph') return;
  const ops = deleteRange(index, start, end);
  const next = body[last + 1];
  const suffix = end.at < lengthOf(endParagraph);
  let after: string | undefined = paragraph.id;
  let following = paragraph.id;
  if (start.at === 0 && (suffix || emptyParagraph === 'after')) {
    after = body[pos - 1]?.id;
  } else if (suffix) {
    following = crypto.randomUUID();
    ops.push(...splitParagraphOps(paragraph, start.at, following));
  } else if (next?.kind === 'paragraph') {
    following = next.id;
  } else {
    following = crypto.randomUUID();
    blocks = [...blocks, { id: following, style: 'Normal' }];
  }
  ops.push({
    type: 'insertParagraphs',
    ...(after ? { after } : cell ? { in: cell.id } : {}),
    paragraphs: blocks,
  });
  return { ops, selection: caretAt({ paragraph: following, at: 0 }) };
}

export function besideBlock(index: DocIndex, id: string, back: boolean) {
  const parent = index.parents.get(id) ?? index.cells.get(id);
  const body = parent ? cellBlocks(parent.position.cell) : index.doc.blocks;
  const at = body.findIndex((b) => b.id === id);
  const neighbor = at >= 0 ? body[at + (back ? -1 : 1)] : undefined;
  const grid = neighbor?.kind === 'table' && index.tables.get(neighbor.id);
  const p =
    neighbor?.kind === 'paragraph'
      ? neighbor
      : grid
        ? back
          ? grid
              .at(grid.table.rows.length - 1, grid.table.columns.length - 1)
              ?.cell.paragraphs.at(-1)
          : grid.at(0, 0)?.cell.paragraphs[0]
        : undefined;
  return p && { paragraph: p.id, at: back ? lengthOf(p) : 0 };
}

export function removeTable(index: DocIndex, id: string): Edit | undefined {
  const parent = index.parents.get(id);
  if (parent) {
    const cell = parent.position.cell;
    const before = Object.entries(cell.tablesBefore ?? {}).find(([, tables]) =>
      tables.some((t) => t.id === id),
    )?.[0];
    if (before)
      return {
        ops: [{ type: 'removeParagraphs', paragraphs: [id] }],
        selection: caretAt({ paragraph: before, at: 0 }),
      };
  }
  const body = index.doc.blocks;
  const at = body.findIndex((b) => b.id === id && b.kind === 'table');
  if (at < 0) return;
  const rest = [...body.slice(at + 1), ...body.slice(0, at).toReversed()];
  const neighbor = rest.find((b) => b.kind === 'paragraph' || b.kind === 'table');
  const paragraph =
    neighbor?.kind === 'paragraph' ? neighbor : neighbor?.rows[0]?.cells[0]?.paragraphs[0];
  const target = paragraph?.id ?? crypto.randomUUID();
  const ops: Op[] = [];
  if (!paragraph)
    ops.push({
      type: 'insertParagraphs',
      after: id,
      paragraphs: [{ id: target, style: 'Normal' }],
    });
  ops.push({ type: 'removeParagraphs', paragraphs: [id] });
  return { ops, selection: caretAt({ paragraph: target, at: 0 }) };
}

// Older files can end in a table. Draw the final line immediately, and store it with the
// first edit so opening the file alone never changes the model or its undo history. Shared by
// every editor on the page: kept by the document, which is content.
const trailing = new WeakMap<Doc, { after: string; paragraph: Paragraph }>();
export function withTableEnd(doc: Doc): Doc {
  const last = doc.blocks.at(-1);
  if (last?.kind !== 'table') return doc;
  const ids = new Set<string>();
  function take(blocks: DocBlock[]) {
    for (const block of blocks) {
      ids.add(block.id);
      if (block.kind !== 'table') continue;
      for (const row of block.rows) {
        ids.add(row.id);
        for (const cell of row.cells) {
          ids.add(cell.id);
          take(cellBlocks(cell));
        }
      }
    }
  }
  take(doc.blocks);
  for (const p of [...(doc.header ?? []), ...(doc.footer ?? [])]) ids.add(p.id);
  for (const note of doc.notes ?? []) {
    ids.add(note.id);
    for (const p of note.paragraphs) ids.add(p.id);
  }
  let n = 0;
  while (ids.has('after-table-' + n)) n++;
  const id = 'after-table-' + n;
  const paragraph = { id, style: 'Normal' };
  const drawn: Doc = { ...doc, blocks: [...doc.blocks, { kind: 'paragraph', ...paragraph }] };
  trailing.set(drawn, { after: last.id, paragraph });
  return drawn;
}

export function tableEndOp(doc: Doc | undefined): Op | undefined {
  const end = doc && trailing.get(doc);
  return end && { type: 'insertParagraphs', after: end.after, paragraphs: [end.paragraph] };
}
