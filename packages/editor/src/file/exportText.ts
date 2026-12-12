// Export › Markdown and Plain Text: the document's body as text, as Word's "Download as Markdown"
// writes it. Headings, lists, bold, italic, strikethrough, links and tables keep their shape;
// other formatting, notes and comments are left out. Deleted suggestions are left out and inserted
// ones kept, as data links read a document (LINK-VALUE-002).

import type { Doc, DocBlock, DocTable, Paragraph, Run } from '@usual-office/core/docs';
import type { LinkValue } from '@usual-office/core/links';
import { tableRows as linkedRows } from '../dataLinks/tableValue.ts';

/** Text a run shows: an inline object (a picture, a link's value) is left out. */
const runText = (run: Run) => (run.object === undefined ? run.text : '').replaceAll('\uFFFC', '');
const kept = (paragraph: Paragraph) => (paragraph.runs ?? []).filter((run) => !run.deleted);
const paragraphText = (paragraph: Paragraph) => kept(paragraph).map(runText).join('');

function headingLevel(style: string): number | undefined {
  if (style === 'Title') return 1;
  const level = /^Heading ([1-6])$/.exec(style);
  return level ? Number(level[1]) : undefined;
}

/** Each block's paragraphs and tables, in reading order. */
type Piece = { paragraph: Paragraph } | { rows: string[][]; markdownRows: string[][] };

function tableRows(table: DocTable, cell: (paragraphs: Paragraph[]) => string): string[][] {
  return table.rows.map((row) =>
    row.cells.flatMap((c) => [cell(c.paragraphs), ...Array<string>((c.span ?? 1) - 1).fill('')]),
  );
}

function linkedPieces(value: LinkValue | undefined): Piece[] {
  if (value === undefined) return [];
  if (value.type === 'value')
    return [{ paragraph: { id: '', style: 'Normal', runs: [{ text: String(value.value) }] } }];
  if (value.type === 'text')
    return value.paragraphs.map((p) => ({
      paragraph: { id: '', style: p.style ?? 'Normal', runs: [{ text: p.text }] },
    }));
  if (value.type === 'table') {
    const rows = linkedRows(value);
    return [{ rows, markdownRows: rows.map((r) => r.map(escapeCell)) }];
  }
  return [];
}

function pieces(blocks: readonly DocBlock[]): Piece[] {
  return blocks.flatMap((block): Piece[] => {
    if (block.kind === 'paragraph') return [{ paragraph: block }];
    if (block.kind === 'table')
      return [
        {
          rows: tableRows(block, (ps) => ps.map(paragraphText).join('\n')),
          markdownRows: tableRows(block, (ps) =>
            ps.map((p) => escapeCell(inlineMarkdown(p))).join('<br>'),
          ),
        },
      ];
    if (block.kind === 'toc')
      return (block.entries ?? block.manualRows ?? []).map((entry) => ({
        paragraph: { id: '', style: 'Normal', runs: [{ text: entry.text }] },
      }));
    return linkedPieces(block.cached);
  });
}

/** The document as plain text: a line a paragraph, a table's cells apart by tabs. */
export function documentText(doc: Doc): string {
  const lines = pieces(doc.blocks).flatMap((piece) =>
    'paragraph' in piece
      ? [
          `${piece.paragraph.label ? `${piece.paragraph.label}\t` : ''}${paragraphText(piece.paragraph)}`,
        ]
      : piece.rows.map((row) => row.map((cell) => cell.replaceAll('\n', ' ')).join('\t')),
  );
  return `${lines.join('\r\n')}\r\n`;
}

const escapeMarkdown = (text: string) => text.replace(/([\\`*_[\]<>#~])/g, '\\$1');
const escapeCell = (text: string) => text.replaceAll('|', '\\|').replaceAll('\n', '<br>');

function inlineMarkdown(paragraph: Paragraph): string {
  let out = '';
  for (const run of kept(paragraph)) {
    const text = runText(run);
    if (text === '') continue;
    // Marks wrap the words only: Markdown has "**bold** ", not "**bold **".
    const [, lead = '', words = '', trail = ''] = /^(\s*)([\s\S]*?)(\s*)$/.exec(text) ?? [];
    if (words === '') {
      out += text;
      continue;
    }
    let inner = escapeMarkdown(words);
    if (run.strike) inner = `~~${inner}~~`;
    if (run.italic) inner = `*${inner}*`;
    if (run.bold) inner = `**${inner}**`;
    if (run.link) inner = `[${inner}](${run.link.replaceAll(' ', '%20').replaceAll(')', '%29')})`;
    out += lead + inner + trail;
  }
  return out;
}

/** The document as Markdown (CommonMark with GitHub's tables and strikethrough). */
export function documentMarkdown(doc: Doc): string {
  const out: string[] = [];
  let inList = false;
  for (const piece of pieces(doc.blocks)) {
    if (!('paragraph' in piece)) {
      const [head = [], ...body] = piece.markdownRows;
      const width = Math.max(1, ...piece.markdownRows.map((r) => r.length));
      const row = (cells: string[]) =>
        `| ${Array.from({ length: width }, (_, i) => cells[i] ?? '').join(' | ')} |`;
      out.push('', row(head), row(Array<string>(width).fill('---')), ...body.map(row));
      inList = false;
      continue;
    }
    const { paragraph } = piece;
    const text = inlineMarkdown(paragraph);
    const level = headingLevel(paragraph.style);
    if (paragraph.list) {
      if (!inList) out.push('');
      const marker = paragraph.list.kind === 'bullet' ? '-' : '1.';
      out.push(`${'   '.repeat(paragraph.list.level)}${marker} ${text}`);
      inList = true;
      continue;
    }
    inList = false;
    if (text.trim() === '') continue;
    // A paragraph that starts like a list item or a heading stays a paragraph.
    const plain = text.replace(/^(\d+)([.)])(\s)/, '$1\\$2$3').replace(/^([-+])(\s)/, '\\$1$2');
    out.push('', level === undefined ? plain : `${'#'.repeat(level)} ${text}`);
  }
  return `${out.join('\n').trim()}\n`;
}
