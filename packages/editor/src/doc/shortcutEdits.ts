import type { DocBlock, DocCell, Op, Paragraph } from '@usual-office/core/docs';
import type { Edit } from './edits.ts';
import { caretAt, lengthOf, type DocIndex, type DocSelection } from './model.ts';
import { sectionsOf, sectionEdit } from './sections.ts';
import { tableSelection } from './table/commands.ts';
import { cellBlocks } from './table/grid.ts';

/** Move a contiguous range past its neighbouring item(s), preserving every model ID. */
function move<T>(items: readonly T[], first: number, end: number, distance: number) {
  if (
    first < 0 ||
    first + distance < 0 ||
    end <= first ||
    end + distance > items.length ||
    !distance
  )
    return;
  const result = [...items],
    selected = result.splice(first, end - first);
  result.splice(first + distance, 0, ...selected);
  return result;
}

function moveInStory(index: DocIndex, paragraphs: Paragraph[]): Op | undefined {
  const id = index.container;
  if (id === 'header' || id === 'footer') return { type: 'setDocPart', part: id, paragraphs };
  const at = index.doc.notes?.findIndex((n) => n.id === id) ?? -1;
  const note = index.doc.notes?.[at];
  if (note) return { type: 'restoreDocNote', id: note.id, at, note: { ...note, paragraphs } };
  for (const section of sectionsOf(index.doc)) {
    const options = section.page.section;
    if (options?.stories?.some((story) => story.id === id)) {
      const stories = options.stories.map((story) =>
        story.id === id ? { ...story, paragraphs } : story,
      );
      return sectionEdit(section, { ...section.page, section: { ...options, stories } });
    }
  }
}
export function moveParagraphs(
  index: DocIndex,
  selection: DocSelection,
  down: boolean,
): Edit | undefined {
  const { start, end } = index.ordered(selection);
  const distance = down ? 1 : -1;
  const throughBreak = start.paragraph !== end.paragraph && end.at === 0;
  function reorder<T extends { id: string }>(
    items: T[],
    operation: (changed: T[]) => Op | undefined,
  ): Edit | undefined {
    const first = items.findIndex((p) => p.id === start.paragraph);
    const last = items.findIndex((p) => p.id === end.paragraph);
    const exclusive = last + Number(!throughBreak);
    const moved = move(items, first, exclusive, distance);
    if (!moved) return;
    const op = operation(moved);
    if (!op) return;
    let next = selection;
    if (throughBreak) {
      const following = moved[exclusive + distance],
        tail = items[exclusive - 1];
      const paragraph = tail && index.paragraph(tail.id);
      if (!paragraph) return;
      const edge =
        following && index.has(following.id)
          ? { paragraph: following.id, at: 0 }
          : { paragraph: paragraph.id, at: lengthOf(paragraph) };
      next =
        index.compare(selection.anchor, selection.focus) <= 0
          ? { anchor: start, focus: edge }
          : { anchor: edge, focus: start };
    }
    return { selection: next, ops: [op] };
  }
  return index.container
    ? reorder(index.paragraphs, (ps) => moveInStory(index, ps))
    : reorder(index.doc.blocks, (blocks) => ({ type: 'setDoc', blocks }));
}
export function moveRows(
  index: DocIndex,
  selection: DocSelection,
  down: boolean,
): Edit | undefined {
  const selected = tableSelection(index, selection);
  if (!selected) return;
  const { grid, bounds } = selected,
    count = grid.table.rows.length;
  // A boundary inside a vertical merge belongs to the same band of rows.
  const joined = (edge: number) => grid.cells.some((p) => p.row < edge && p.bottom > edge);
  let first = bounds.top,
    end = bounds.bottom;
  while (joined(first)) first--;
  while (joined(end)) end++;
  let destination = down ? end + 1 : first - 1;
  while (joined(destination)) destination += down ? 1 : -1;
  if (destination < 0 || destination > count) return;
  const distance = destination - (down ? end : first);
  const rows = move(grid.table.rows, first, end, distance);
  if (!rows) return;
  const band = selection.band;
  return {
    selection:
      band?.axis === 'Row'
        ? { ...selection, band: { ...band, at: band.at + distance } }
        : selection,
    ops: [{ type: 'restoreDocTable', table: { ...grid.table, rows } }],
  };
}
export function splitTable(index: DocIndex, selection: DocSelection): Edit | undefined {
  const here = index.cells.get(selection.focus.paragraph);
  if (!here) return;
  const {
      grid,
      position: { row },
    } = here,
    table = grid.table;
  const parent = index.parents.get(table.id);
  const blocks = parent ? cellBlocks(parent.position.cell) : index.doc.blocks;
  const i = blocks.findIndex((b) => b.id === table.id);
  if (i < 0) return;
  const separator = { kind: 'paragraph', id: crypto.randomUUID(), style: 'Normal' } as const;
  const replacement: DocBlock[] = [separator];
  if (row) {
    const top = table.rows.slice(0, row).map((r) => ({
      ...r,
      cells: r.cells.map((c) => {
        const p = grid.byId.get(c.id);
        return p && p.bottom > row ? { ...c, rowSpan: row - p.row } : c;
      }),
    }));
    const bottom = table.rows.slice(row);
    const first = bottom[0];
    if (!first) return;
    // A merge crossing the split ends at each new table's edge. Its text stays above.
    const cells = grid.cells
      .filter((p) => p.row <= row && p.bottom > row)
      .toSorted((a, b) => a.col - b.col)
      .map((p): DocCell => {
        if (p.row === row) return p.cell;
        const { tablesBefore: _nested, ...format } = p.cell;
        return {
          ...format,
          id: crypto.randomUUID(),
          rowSpan: p.bottom - row,
          paragraphs: [{ id: crypto.randomUUID(), style: p.cell.paragraphs[0]?.style ?? 'Normal' }],
        };
      });
    bottom[0] = { ...first, cells };
    replacement.unshift({ kind: 'table', ...table, rows: top });
    replacement.push({ kind: 'table', ...table, id: crypto.randomUUID(), rows: bottom });
  } else replacement.push({ kind: 'table', ...table });
  const changed = blocks.toSpliced(i, 1, ...replacement);
  const after = caretAt({ paragraph: separator.id, at: 0 });
  if (!parent) return { selection: after, ops: [{ type: 'setDoc', blocks: changed }] };
  const paragraphs: Paragraph[] = [],
    tablesBefore: NonNullable<DocCell['tablesBefore']> = {};
  let tables: NonNullable<DocCell['tablesBefore']>[string] = [];
  for (const block of changed) {
    if (block.kind === 'table') {
      const { kind: _kind, ...nested } = block;
      tables.push(nested);
    }
    if (block.kind === 'paragraph') {
      const { kind: _kind, ...p } = block;
      paragraphs.push(p);
      if (tables.length) tablesBefore[p.id] = tables;
      tables = [];
    }
  }
  const rows = parent.grid.table.rows.map((r) => ({
    ...r,
    cells: r.cells.map((c) =>
      c.id === parent.position.cell.id ? { ...c, paragraphs, tablesBefore } : c,
    ),
  }));
  return {
    selection: after,
    ops: [{ type: 'restoreDocTable', table: { ...parent.grid.table, rows } }],
  };
}
