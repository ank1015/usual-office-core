import type { DocBlock, DocTable, Op, Paragraph } from '@usual-office/core';
import { copied, textFragment, fragmentHtml, fragmentText, isParagraph } from '../clipboard.ts';
import { fromHtml, fromTsv } from '../../sheet/clipboard.ts';
import { caretAt, type DocIndex, type DocSelection, type Styles } from '../model.ts';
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
import { TableGrid } from './grid.ts';

type Block = Exclude<DocBlock, { kind: 'toc' }>;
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
  if (!blocks.some((p) => p.kind === 'table' || p.kind === 'sheetTable')) return;
  const paragraphs = new Map(copied(index, at).map((p) => [p.id, p]));
  return blocks.flatMap((block): Block[] => {
    if (block.kind === 'toc') return [];
    if (block.kind !== 'paragraph') return [block];
    const paragraph = paragraphs.get(block.id);
    return paragraph ? [{ ...paragraph, kind: 'paragraph' }] : [];
  });
}

export function clipboardSelection(
  index: DocIndex,
  at: DocSelection,
  styles: Styles,
  linked?: string,
) {
  const live = linked && index.doc.blocks.find((b) => b.kind === 'sheetTable' && b.id === linked);
  const blocks = live && live.kind === 'sheetTable' ? [live] : clipped(index, at);
  if (!blocks) {
    const paragraphs = copied(index, at);
    return { text: fragmentText(paragraphs), html: fragmentHtml(paragraphs, styles) };
  }
  const text: string[] = [],
    html: string[] = [];
  for (const block of blocks) {
    if (block.kind === 'paragraph') {
      text.push(fragmentText([block]));
      html.push(fragmentHtml([block], styles));
    } else {
      const table = block.kind === 'table' ? block : index.tables.get(block.id)?.table;
      if (!table) continue;
      text.push(
        table.rows.map((r) => r.cells.map((c) => fragmentText(c.paragraphs)).join('\t')).join('\n'),
      );
      html.push(
        '<table>' +
          table.rows
            .map(
              (r) =>
                '<tr>' +
                r.cells
                  .map(
                    (c) =>
                      `<td rowspan="${c.rowSpan ?? 1}" colspan="${c.span ?? 1}">${fragmentHtml(c.paragraphs, styles)}</td>`,
                  )
                  .join('') +
                '</tr>',
            )
            .join('') +
          '</table>',
      );
    }
  }
  const data = JSON.stringify(blocks)
    .replaceAll('&', '&amp;')
    .replaceAll('"', '&quot;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;');
  return { text: text.join('\n'), html: `<div ${attribute}="${data}">${html.join('')}</div>` };
}

export function cutSelection(index: DocIndex, sheet: string, at: DocSelection, linked?: string) {
  const table = linked ?? selectedTable(index, at);
  return table ? removeTable(index, sheet, table) : deleteSelection(index, sheet, at);
}

function object(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object';
}
function validBlock(b: unknown): b is Block {
  if (!object(b) || typeof b['id'] !== 'string') return false;
  if (b['kind'] === 'paragraph') return isParagraph(b);
  if (b['kind'] === 'sheetTable')
    return typeof b['ref'] === 'string' && typeof b['formatting'] === 'boolean';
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

/** Import a rectangular sheet range even when the source only provides TSV. */
export function sheetRange(
  html: string | undefined,
  text: string | undefined,
  width: number,
): Block[] | undefined {
  let grid: string[][] | undefined;
  if (html) {
    if (!/<table[\s>]/i.test(html)) return;
    const template = document.createElement('template');
    template.innerHTML = html;
    const table = template.content.querySelector('table');
    if (!table) return;
    table.remove();
    template.content.querySelectorAll('style,script').forEach((el) => el.remove());
    if (template.content.textContent?.trim()) return;
    grid = fromHtml(table.outerHTML);
  } else if (text?.includes('\t')) {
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

function newBlock(block: Block): Block {
  if (block.kind !== 'table') return { ...block, id: fresh() };
  return {
    ...block,
    id: fresh(),
    rows: block.rows.map((r) => ({
      ...r,
      id: fresh(),
      cells: r.cells.map((c) => ({
        ...c,
        id: fresh(),
        paragraphs: c.paragraphs.map((p) => ({ ...p, id: fresh() })),
      })),
    })),
  };
}

function pasteCells(
  index: DocIndex,
  at: DocSelection,
  sheet: string,
  source: DocTable,
): Edit | undefined {
  const target = tableSelection(index, at);
  if (!target) return;
  const ops: Op[] = [];
  const replaced: string[] = [];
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
    ops.push({ type: 'insertParagraphs', sheet, in: dest.cell.id, paragraphs: p.cell.paragraphs });
    replaced.push(...dest.cell.paragraphs.map((paragraph) => paragraph.id));
  }
  if (!replaced.length) return;
  ops.push({ type: 'removeParagraphs', sheet, paragraphs: replaced });
  return { ops, selection: cellCaret(grid.cells[0]?.cell) };
}

export function pasteBlocks(
  index: DocIndex,
  sheet: string,
  at: DocSelection,
  source: Block[],
): Edit | undefined {
  const blocks = source.map(newBlock);
  const first = blocks[0],
    last = blocks.at(-1);
  if (!first || !last) return;
  if (index.cells.has(at.focus.paragraph))
    return first.kind === 'table' && blocks.length === 1
      ? pasteCells(index, at, sheet, first)
      : undefined;
  if (last.kind !== 'paragraph') {
    const ops = insertBlocks(index, at, sheet, blocks);
    return (
      ops && { ops, selection: first.kind === 'table' ? cellCaret(first.rows[0]?.cells[0]) : at }
    );
  }
  // Join the copied paragraph fragments to the two sides of the destination caret.
  const { start, end } = index.ordered(at);
  const into = index.paragraph(start.paragraph);
  if (!into || !index.doc.blocks.some((b) => b.id === end.paragraph)) return;
  const ops = deleteRange(index, sheet, start, end);
  const prefix = first.kind === 'paragraph';
  const split = prefix || start.at > 0;
  const tailId = split ? last.id : into.id;
  if (split) ops.push(...splitParagraphOps(sheet, into, start.at, tailId));
  const middle = blocks.slice(prefix ? 1 : 0, -1);
  const before = index.doc.blocks.findIndex((b) => b.id === into.id) - 1;
  const after = split ? into.id : index.doc.blocks[before]?.id;
  if (middle.length)
    ops.push({ type: 'insertParagraphs', sheet, ...(after && { after }), paragraphs: middle });
  function put(p: Paragraph, id: string, offset: number) {
    for (const { text, ...marks } of p.runs ?? []) {
      ops.push({ type: 'insertText', sheet, paragraph: id, at: offset, text, marks });
      offset += text.length;
    }
    return offset;
  }
  if (prefix && start.at === 0)
    ops.push({
      type: 'setParagraph',
      sheet,
      paragraph: into.id,
      style: first.style,
      settings: settingsOf(first),
    });
  if (prefix) put(first, into.id, start.at);
  const tail: Op = {
    type: 'setParagraph',
    sheet,
    paragraph: tailId,
    style: last.style,
    settings: settingsOf(last),
  };
  ops.push(tail);
  return { ops, selection: caretAt({ paragraph: tailId, at: put(last, tailId, 0) }) };
}
