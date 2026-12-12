import type { DocBlock, DocTable, Op, Paragraph } from '@usual-office/core/docs';
import {
  copyBoxStories,
  copied,
  textFragment,
  fragmentHtml,
  fragmentText,
  isParagraph,
} from '../clipboard.ts';
import { fromTsv } from '../../editor/clipboard.ts';
import { caretAt, type DocIndex, type DocSelection, type Place, type Styles } from '../model.ts';
import {
  deleteRange,
  deleteSelection,
  settingsOf,
  splitParagraphOps,
  type Edit,
} from '../edits.ts';
import { insertBlocks, removeTable } from './blocks.ts';
import { cellCaret, selectedTable, tableSelection } from './commands.ts';
import { leadingTableInRange } from './deleteRange.ts';
import { TableGrid, cellBlocks } from './grid.ts';

type Block = Exclude<DocBlock, { kind: 'toc' | 'linked' }>;
const attribute = 'data-usual-office-blocks';
const fresh = () => crypto.randomUUID();

export function clipped(index: DocIndex, at: DocSelection): Block[] | undefined {
  const range = tableSelection(index, at);
  if (
    range &&
    (at.cells || range.first !== range.last) &&
    index.cells.get(at.anchor.paragraph)?.grid === range.grid
  ) {
    const { table } = range.grid;
    const { top, bottom, left, right } = range.bounds;
    // A merged cell can start outside the copied rectangle. Its intersection starts at
    // the clipped rectangle's edge and carries its contents once.
    const rows = table.rows.slice(top, bottom).map((row, i) => ({
      ...row,
      cells: range.cells
        .filter((p) => Math.max(p.row, top) === top + i)
        .toSorted((a, b) => a.col - b.col)
        .map((p) => ({
          ...p.cell,
          span: Math.min(p.right, right) - Math.max(p.col, left),
          rowSpan: Math.min(p.bottom, bottom) - Math.max(p.row, top),
        })),
    }));
    return [{ ...table, kind: 'table', columns: table.columns.slice(left, right), rows }];
  }
  const { start, end } = index.ordered(at);
  const body = index.doc.blocks;
  const firstId = leadingTableInRange(index, start, end) ?? start.paragraph;
  const a = body.findIndex((b) => b.id === firstId),
    b = body.findIndex((p) => p.id === end.paragraph);
  if (a < 0 || b <= a) return;
  const blocks = body.slice(a, b + 1);
  if (!blocks.some((p) => p.kind === 'table')) return;
  const paragraphs = new Map(copied(index, at).map((p) => [p.id, p]));
  return blocks.flatMap((block): Block[] => {
    if (block.kind === 'toc' || block.kind === 'linked') return [];
    if (block.kind !== 'paragraph') return [block];
    const paragraph = paragraphs.get(block.id);
    return paragraph ? [{ ...paragraph, kind: 'paragraph' }] : [];
  });
}

export function clipboardSelection(index: DocIndex, at: DocSelection, styles: Styles) {
  const blocks = clipped(index, at);
  if (!blocks) {
    const paragraphs = copied(index, at);
    return { text: fragmentText(paragraphs), html: fragmentHtml(paragraphs, styles) };
  }
  function render(list: readonly (DocBlock | Paragraph)[]): { text: string; html: string } {
    const text: string[] = [],
      html: string[] = [];
    for (const block of list) {
      if (!('kind' in block) || block.kind === 'paragraph') {
        text.push(fragmentText([block]));
        html.push(fragmentHtml([block], styles));
      } else if (block.kind === 'table') {
        const rows = block.rows.map((r) =>
          r.cells.map((c) => ({ cell: c, content: render(cellBlocks(c)) })),
        );
        text.push(rows.map((row) => row.map((c) => c.content.text).join('\t')).join('\n'));
        html.push(
          '<table>' +
            rows
              .map(
                (row) =>
                  '<tr>' +
                  row
                    .map(
                      ({ cell, content }) =>
                        `<td rowspan="${cell.rowSpan ?? 1}" colspan="${cell.span ?? 1}">${content.html}</td>`,
                    )
                    .join('') +
                  '</tr>',
              )
              .join('') +
            '</table>',
        );
      }
    }
    return { text: text.join('\n'), html: html.join('') };
  }
  const { text, html } = render(blocks);
  const data = JSON.stringify(blocks)
    .replaceAll('&', '&amp;')
    .replaceAll('"', '&quot;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;');
  return { text, html: `<div ${attribute}="${data}">${html}</div>` };
}

export function cutSelection(index: DocIndex, at: DocSelection) {
  const table = selectedTable(index, at);
  return table ? removeTable(index, table) : deleteSelection(index, at);
}

function object(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object';
}
function validBlock(b: unknown): b is Block {
  if (!object(b) || typeof b['id'] !== 'string') return false;
  if (b['kind'] === 'paragraph') return isParagraph(b);
  return (
    b['kind'] === 'table' &&
    Array.isArray(b['columns']) &&
    b['columns'].length > 0 &&
    b['columns'].every((w: unknown) => typeof w === 'number' && w > 0) &&
    Array.isArray(b['rows']) &&
    b['rows'].length > 0 &&
    object(b['rows'][0]) &&
    Array.isArray(b['rows'][0]['cells']) &&
    b['rows'][0]['cells'].length > 0 &&
    b['rows'].every(
      (r: unknown) =>
        object(r) &&
        Array.isArray(r['cells']) &&
        r['cells'].every(
          (c: unknown) =>
            object(c) &&
            Array.isArray(c['paragraphs']) &&
            c['paragraphs'].length &&
            c['paragraphs'].every(isParagraph),
        ),
    )
  );
}

export function clipboardBlocks(html: string): Block[] | undefined {
  if (!html.includes(attribute)) return;
  const raw = new DOMParser()
    .parseFromString(html, 'text/html')
    .querySelector('[' + attribute + ']')
    ?.getAttribute(attribute);
  if (!raw) return;
  try {
    const blocks: unknown = JSON.parse(raw);
    if (Array.isArray(blocks) && blocks.length && blocks.every(validBlock)) return blocks;
  } catch {
    // A clipboard manager may truncate the embedded data. The ordinary HTML is still readable.
  }
  return;
}

/** Import a rectangular documentId range even when the source only provides TSV. */
export function sheetRange(
  html: string | undefined,
  text: string | undefined,
  width: number,
): Block[] | undefined {
  let grid: string[][] | undefined;
  if (!html && text?.includes('\t')) {
    grid = fromTsv(text);
  }
  const count = grid?.[0]?.length;
  if (!grid || !count || grid.some((row) => row.length !== count)) return;
  return [
    {
      kind: 'table',
      id: fresh(),
      style: 'Table Grid',
      columns: Array<number>(count).fill(width / count),
      rows: grid.map((row) => ({
        id: fresh(),
        cells: row.map((value) => ({ id: fresh(), paragraphs: textFragment(value) })),
      })),
    },
  ];
}

function cloneCell(c: import('@usual-office/core/docs').DocCell, anchors?: Map<string, Place>) {
  const tablesBefore: NonNullable<typeof c.tablesBefore> = {};
  const paragraphs = c.paragraphs.map((p) => {
    const id = fresh();
    anchors?.set(p.id, { paragraph: id, at: 0 });
    const nested = c.tablesBefore?.[p.id];
    if (nested) tablesBefore[id] = nested.map((t) => cloneTable(t, anchors));
    return { ...copyBoxStories(p), id };
  });
  return { ...c, id: fresh(), paragraphs, tablesBefore };
}
function cloneTable(table: DocTable, anchors?: Map<string, Place>): DocTable {
  return {
    ...table,
    id: fresh(),
    rows: table.rows.map((r) => ({
      ...r,
      id: fresh(),
      cells: r.cells.map((c) => cloneCell(c, anchors)),
    })),
  };
}
function newBlock(block: Block, anchors?: Map<string, Place>): Block {
  if (block.kind !== 'table') {
    const id = fresh();
    anchors?.set(block.id, { paragraph: id, at: 0 });
    return { ...copyBoxStories(block), id };
  }
  return { ...cloneTable(block, anchors), kind: 'table' };
}

function pasteCells(index: DocIndex, at: DocSelection, source: DocTable): Edit | undefined {
  const target = tableSelection(index, at);
  if (!target) return;
  const replacements = new Map<string, (typeof source.rows)[number]['cells'][number]>();
  const grid = new TableGrid(source);
  for (const p of grid.cells) {
    const dest = target.grid.at(target.bounds.top + p.row, target.bounds.left + p.col);
    if (
      !dest ||
      dest.row !== target.bounds.top + p.row ||
      dest.col !== target.bounds.left + p.col ||
      dest.right - dest.col !== p.right - p.col ||
      dest.bottom - dest.row !== p.bottom - p.row
    )
      return;
    replacements.set(dest.cell.id, {
      ...dest.cell,
      paragraphs: p.cell.paragraphs,
      tablesBefore: p.cell.tablesBefore ?? {},
    });
  }
  if (!replacements.size) return;
  const table = target.grid.table;
  return {
    ops: [
      {
        type: 'restoreDocTable',
        table: {
          ...table,
          rows: table.rows.map((r) => ({
            ...r,
            cells: r.cells.map((c) => replacements.get(c.id) ?? c),
          })),
        },
      },
    ],
    selection: cellCaret(grid.cells[0]?.cell),
  };
}

export function pasteBlocks(
  index: DocIndex,
  at: DocSelection,
  source: Block[],
  anchors?: Map<string, Place>,
): Edit | undefined {
  const blocks = source.map((block) => newBlock(block, anchors));
  const first = blocks[0],
    last = blocks.at(-1);
  if (!first || !last) return;
  if (index.cells.has(at.focus.paragraph)) {
    if (
      (at.cells || index.cellRange(at.anchor, at.focus)) &&
      first.kind === 'table' &&
      blocks.length === 1
    )
      return pasteCells(index, at, first);
    const ops = insertBlocks(index, at, blocks);
    if (!ops) return;
    return {
      ops,
      selection:
        first.kind === 'table'
          ? cellCaret(first.rows[0]?.cells[0])
          : caretAt({ paragraph: first.id, at: 0 }),
    };
  }
  if (last.kind !== 'paragraph') {
    const ops = insertBlocks(index, at, blocks);
    return (
      ops && { ops, selection: first.kind === 'table' ? cellCaret(first.rows[0]?.cells[0]) : at }
    );
  }
  // Join the copied paragraph fragments to the two sides of the destination caret.
  const { start, end } = index.ordered(at);
  const into = index.paragraph(start.paragraph);
  if (!into || !index.doc.blocks.some((b) => b.id === end.paragraph)) return;
  const ops = deleteRange(index, start, end);
  const prefix = first.kind === 'paragraph';
  const split = prefix || start.at > 0;
  const tailId = split ? last.id : into.id;
  const head = source[0],
    endBlock = source.at(-1);
  if (prefix && head) anchors?.set(head.id, start);
  if (endBlock) anchors?.set(endBlock.id, { paragraph: tailId, at: 0 });
  if (split) ops.push(...splitParagraphOps(into, start.at, tailId));
  const middle = blocks.slice(prefix ? 1 : 0, -1);
  const before = index.doc.blocks.findIndex((b) => b.id === into.id) - 1;
  const after = split ? into.id : index.doc.blocks[before]?.id;
  if (middle.length)
    ops.push({ type: 'insertParagraphs', ...(after && { after }), paragraphs: middle });
  function put(p: Paragraph, id: string, offset: number) {
    for (const { text, ...marks } of p.runs ?? []) {
      ops.push({ type: 'insertText', paragraph: id, at: offset, text, marks });
      offset += text.length;
    }
    return offset;
  }
  if (prefix && start.at === 0)
    ops.push({
      type: 'setParagraph',
      paragraph: into.id,
      style: first.style,
      settings: settingsOf(first),
    });
  if (prefix) put(first, into.id, start.at);
  const tail: Op = {
    type: 'setParagraph',
    paragraph: tailId,
    style: last.style,
    settings: settingsOf(last),
  };
  ops.push(tail);
  return { ops, selection: caretAt({ paragraph: tailId, at: put(last, tailId, 0) }) };
}
