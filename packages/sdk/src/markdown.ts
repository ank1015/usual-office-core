// Documents as Markdown (AGENTS-DOCS-003, 013 and 014).
import type {
  DocBlock,
  DocObject,
  DocTable,
  Marks,
  NumberingFormat,
  Paragraph,
  ParagraphAlign,
  ParagraphList,
  Run,
} from '@usual-office/core';

import { tableGrid } from './doc-tables.ts';

export const OBJECT = '\uFFFC';
const COLUMN_BREAK = '\\columnbreak';
export const PAGE_BREAK = '\\pagebreak';
/** The font code is written in, as Word's. */
export const CODE_FONT = 'Consolas';

/** A paragraph as Markdown makes it: no ID yet. */
export type Block = {
  kind?: 'paragraph';
  style: string;
  runs: Run[];
  list?: ParagraphList;
  pageBreakBefore?: boolean;
  columnBreakBefore?: boolean;
};
export type MarkdownTable = {
  kind: 'table';
  rows: Run[][][][];
  align: (ParagraphAlign | undefined)[];
};
export type MarkdownBlock = Block | MarkdownTable | { kind: 'toc' };
export type BodyBlock =
  (Paragraph & { kind?: 'paragraph' }) | Exclude<DocBlock, { kind: 'paragraph' }>;
export function isBodyParagraph(block: BodyBlock): block is Paragraph & { kind?: 'paragraph' } {
  return block.kind === undefined || block.kind === 'paragraph';
}
export type ObjectMarkdown = (object: DocObject, paragraph: Paragraph, index: number) => string;

type InlineOptions = {
  pageFields?: boolean;
  note?: (label: string) => DocObject | undefined;
  picture?: (source: string) => DocObject | undefined;
};

/** The marks Markdown has. */
type MdMarks = {
  bold?: true;
  italic?: true;
  strike?: true;
  underline?: true;
  code?: true;
  link?: string;
  object?: DocObject;
};

const PUNCTUATION = /^[!-/:-@[-`{-~]$/;
const SPACE = /\s/;
const ALNUM = /[\p{L}\p{N}]/u;
const EMPHASIS_SEPARATOR = '<!---->';
/** Limit recursion through links, underline and strike spans. */
const MAX_DEPTH = 16;

// ─── Reading ────────────────────────────────────────────────────────────────────────────────

/** A run of the text and marks, as the engine has it. */
function runOf(text: string, marks: MdMarks): Run {
  const run: Run = { text };
  if (marks.bold) run.bold = true;
  if (marks.italic) run.italic = true;
  if (marks.underline) run.underline = true;
  if (marks.strike) run.strike = true;
  if (marks.code) run.font = CODE_FONT;
  if (marks.link !== undefined) run.link = marks.link;
  if (marks.object !== undefined) run.object = marks.object;
  return run;
}

const sameMarks = (a: Marks, b: Marks) =>
  a.bold === b.bold &&
  a.italic === b.italic &&
  a.underline === b.underline &&
  a.strike === b.strike &&
  a.script === b.script &&
  a.font === b.font &&
  a.size === b.size &&
  a.color === b.color &&
  a.highlight === b.highlight &&
  a.link === b.link &&
  a.object === undefined &&
  b.object === undefined;

/** Runs as the engine keeps them: none empty, none with the same marks as the one before. */
export function normalRuns(runs: Run[]): Run[] {
  const out: Run[] = [];
  for (const run of runs) {
    if (run.text === '') continue;
    const last = out.at(-1);
    if (last !== undefined && sameMarks(last, run)) last.text += run.text;
    else out.push({ ...run });
  }
  return out;
}

type Piece = [string, MdMarks];
type Emphasis = 'bold' | 'italic';
type Delimiter = {
  marker: '*' | '_';
  length: number;
  remaining: number;
  canOpen: boolean;
  canClose: boolean;
  opens: Emphasis[];
  closes: Emphasis[];
};
type Inline = Piece | Delimiter;

const PUNCT_BEFORE = /[\p{P}\p{S}]$/u;
const PUNCT_AFTER = /^[\p{P}\p{S}]/u;
const TEXT_BEFORE = /[^\s\p{P}\p{S}]$/u;
const TEXT_AFTER = /^[^\s\p{P}\p{S}]/u;

function delimiterAt(src: string, i: number, marker: Delimiter['marker']): Delimiter {
  let end = i + 1;
  while (src[end] === marker) end++;
  const before = src.slice(Math.max(0, i - 2), i);
  const after = src.slice(end, end + 2);
  const spaceBefore = i === 0 || SPACE.test(src[i - 1] ?? '');
  const spaceAfter = end === src.length || SPACE.test(src[end] ?? '');
  const punctBefore = PUNCT_BEFORE.test(before);
  const punctAfter = PUNCT_AFTER.test(after);
  const left = !spaceAfter && (!punctAfter || spaceBefore || punctBefore);
  const right = !spaceBefore && (!punctBefore || spaceAfter || punctAfter);
  const length = end - i;
  return {
    marker,
    length,
    remaining: length,
    canOpen: left && (marker === '*' || !right || punctBefore),
    canClose: right && (marker === '*' || !left || punctAfter),
    opens: [],
    closes: [],
  };
}

/** Pair emphasis delimiter runs, then apply their marks to the text between them. */
function emphasized(inlines: Inline[], marks: MdMarks): Piece[] {
  if (inlines.every((inline) => Array.isArray(inline))) return inlines;
  const openers: { index: number; delimiter: Delimiter }[] = [];
  // A search that found no opener need not visit the same candidates for a similar closer.
  const floors = new Map<string, number>();
  for (const [index, closer] of inlines.entries()) {
    if (Array.isArray(closer)) continue;
    if (closer.canClose) {
      const key = `${closer.marker}:${closer.canOpen}:${closer.length % 3}`;
      const floor = floors.get(key) ?? -1;
      while (closer.remaining > 0) {
        let at = openers.length - 1;
        let opener: Delimiter | undefined;
        for (; at >= 0; at--) {
          const entry = openers[at];
          if (entry === undefined || entry.index <= floor) break;
          const candidate = entry.delimiter;
          if (candidate.marker !== closer.marker) continue;
          // A run that can both open and close cannot steal a delimiter from a nested span.
          if (
            (candidate.canClose || closer.canOpen) &&
            (candidate.length + closer.length) % 3 === 0 &&
            (candidate.length % 3 !== 0 || closer.length % 3 !== 0)
          ) {
            continue;
          }
          opener = candidate;
          break;
        }
        if (opener === undefined) {
          floors.set(key, openers.at(-1)?.index ?? -1);
          break;
        }
        const count = opener.remaining >= 2 && closer.remaining >= 2 ? 2 : 1;
        const mark = count === 2 ? 'bold' : 'italic';
        opener.remaining -= count;
        closer.remaining -= count;
        opener.opens.push(mark);
        closer.closes.push(mark);
        openers.length = at + Number(opener.remaining > 0);
      }
    }
    if (closer.canOpen && closer.remaining > 0) openers.push({ index, delimiter: closer });
  }

  const pieces: Piece[] = [];
  const active = { bold: 0, italic: 0 };
  for (const inline of inlines) {
    if (!Array.isArray(inline)) for (const mark of inline.closes) active[mark]--;
    const [text, inner] = Array.isArray(inline)
      ? inline
      : [inline.marker.repeat(inline.remaining), marks];
    if (text !== '') {
      pieces.push([
        text,
        {
          ...inner,
          ...(active.bold > 0 ? { bold: true } : {}),
          ...(active.italic > 0 ? { italic: true } : {}),
        },
      ]);
    }
    if (!Array.isArray(inline)) for (const mark of inline.opens) active[mark]++;
  }
  return pieces;
}

/** The opening backtick run and its matching closing run, if present. */
function codeAt(src: string, start: number) {
  let length = 1;
  while (src[start + length] === '`') length++;
  const fence = '`'.repeat(length);
  let close = src.indexOf(fence, start + length);
  while (close !== -1 && src[close + length] === '`') {
    let after = close + length;
    while (src[after] === '`') after++;
    close = src.indexOf(fence, after);
  }
  return { length, close };
}

/** `[text](url)` at `i` (at its `[`): where its text is, and where it ends. */
function linkAt(src: string, i: number): { from: number; to: number; end: number } | undefined {
  let depth = 0;
  let j = i;
  for (; j < src.length; j++) {
    const c = src[j];
    if (c === '\\') j++;
    else if (c === '`') {
      const { length, close } = codeAt(src, j);
      j = (close === -1 ? j : close) + length - 1;
    } else if (c === '[') depth++;
    else if (c === ']' && --depth === 0) break;
  }
  if (j >= src.length || src[j + 1] !== '(') return undefined;
  let k = j + 2;
  let parens = 1;
  for (; k < src.length; k++) {
    const c = src[k];
    if (c === '\\') k++;
    else if (c === '(') parens++;
    else if (c === ')' && --parens === 0) break;
  }
  if (k >= src.length) return undefined;
  return { from: i + 1, to: j, end: k + 1 };
}

function destination(src: string, link: { to: number; end: number }): string {
  return src.slice(link.to + 2, link.end - 1).replace(/\\([!-/:-@[-`{-~])/g, '$1');
}

const NOTE_REF = /^\[\^([\w-]+)\]/;

/**
 * The text from `i` to its `closer` (to the end when there is none), as pieces with their
 * marks; undefined when the closer is not there, so that its opener is text.
 */
function span(
  src: string,
  i: number,
  closer: string | undefined,
  marks: MdMarks,
  depth: number,
  options: InlineOptions,
): { end: number; pieces: Piece[] } | undefined {
  const inlines: Inline[] = [];
  let text = '';
  const flush = () => {
    if (text !== '') inlines.push([text, marks]);
    text = '';
  };
  while (i < src.length) {
    const c = src[i] ?? '';
    if (
      closer !== undefined &&
      src.startsWith(closer, i) &&
      (closer === '</u>' || (i > 0 && !SPACE.test(src[i - 1] ?? '')))
    ) {
      flush();
      return { end: i + closer.length, pieces: emphasized(inlines, marks) };
    }
    if (c === '\\' && PUNCTUATION.test(src[i + 1] ?? '')) {
      text += src[i + 1];
      i += 2;
      continue;
    }
    if (c === '`') {
      const { length: n, close } = codeAt(src, i);
      if (close === -1) {
        text += '`'.repeat(n);
        i += n;
        continue;
      }
      let code = src.slice(i + n, close);
      if (code.length >= 2 && code.startsWith(' ') && code.endsWith(' ') && code.trim() !== '') {
        code = code.slice(1, -1);
      }
      flush();
      if (code !== '') inlines.push([code, { ...marks, code: true }]);
      i = close + n;
      continue;
    }
    if (depth < MAX_DEPTH && src.startsWith('<u>', i)) {
      const inner = span(src, i + 3, '</u>', { ...marks, underline: true }, depth + 1, options);
      if (inner !== undefined) {
        flush();
        for (const piece of inner.pieces) inlines.push(piece);
        i = inner.end;
        continue;
      }
    }
    if (src.startsWith(EMPHASIS_SEPARATOR, i)) {
      i += EMPHASIS_SEPARATOR.length;
      continue;
    }
    const br = /^<br\s*\/?>/i.exec(src.slice(i, i + 8));
    if (br !== null) {
      text += ' ';
      i += br[0].length;
      continue;
    }
    if (options.pageFields && c === '{') {
      const field = /^\{(pages?)\}/.exec(src.slice(i));
      if (field !== null) {
        flush();
        inlines.push([
          OBJECT,
          { ...marks, object: { kind: field[1] === 'pages' ? 'pages' : 'page' } },
        ]);
        i += field[0].length;
        continue;
      }
    }
    if (c === '!' && src[i + 1] === '[') {
      const picture = linkAt(src, i + 1);
      if (picture !== undefined) {
        const object = options.picture?.(destination(src, picture));
        if (object !== undefined) {
          flush();
          inlines.push([OBJECT, { ...marks, object }]);
        }
        i = picture.end;
        continue;
      }
    }
    if (c === '[' && depth < MAX_DEPTH) {
      const ref = NOTE_REF.exec(src.slice(i));
      const note = ref?.[1] === undefined ? undefined : options.note?.(ref[1]);
      if (ref !== null && note !== undefined) {
        flush();
        inlines.push([OBJECT, { ...marks, object: note }]);
        i += ref[0].length;
        continue;
      }
      const link = marks.link === undefined ? linkAt(src, i) : undefined;
      if (link !== undefined) {
        const inner = span(
          src.slice(link.from, link.to),
          0,
          undefined,
          {
            ...marks,
            link: destination(src, link),
          },
          depth + 1,
          options,
        );
        flush();
        for (const piece of inner?.pieces ?? []) inlines.push(piece);
        i = link.end;
        continue;
      }
    }
    if (
      depth < MAX_DEPTH &&
      src.startsWith('~~', i) &&
      !SPACE.test(src[i + 2] ?? '') &&
      src.indexOf('~~', i + 2) !== -1
    ) {
      const inner = span(src, i + 2, '~~', { ...marks, strike: true }, depth + 1, options);
      if (inner !== undefined && inner.pieces.length > 0) {
        flush();
        for (const piece of inner.pieces) inlines.push(piece);
        i = inner.end;
        continue;
      }
    }
    if (c === '*' || c === '_') {
      const delimiter = delimiterAt(src, i, c);
      flush();
      inlines.push(delimiter);
      i += delimiter.length;
      continue;
    }
    text += c;
    i++;
  }
  if (closer !== undefined) return undefined;
  flush();
  return { end: i, pieces: emphasized(inlines, marks) };
}

/** A paragraph's text as Markdown writes it, as runs. */
export function inlineOf(markdown: string, options: InlineOptions = {}): Run[] {
  const text = markdown.replace(/[\t\n\r]/g, ' ').trim();
  const pieces = span(text, 0, undefined, {}, 0, options)?.pieces ?? [];
  return normalRuns(pieces.map(([t, marks]) => runOf(t, marks)));
}

type Open = { style: string; list?: ParagraphList; lines: string[] };

function blockOf(open: Open, options: InlineOptions): Block {
  const text = open.lines
    .map((line, i) =>
      // A hard line break (a `\` at a line's end) is a space too.
      i < open.lines.length - 1 && /(^|[^\\])(\\\\)*\\$/.test(line) ? line.slice(0, -1) : line,
    )
    .map((line) => line.trim())
    .join(' ');
  const block: Block = { style: open.style, runs: inlineOf(text, options) };
  if (open.list !== undefined) block.list = open.list;
  return block;
}

const HEADING = /^ {0,3}(#{1,6})(?:[ \t]+(.*?))?(?:[ \t]+#+)?[ \t]*$/;
const ITEM = /^( *)([-*+]|(\d{1,9})([.)]))(?:[ \t]+(.*))?$/;
const RULE = /^ {0,3}([-*_])(?: *\1){2,} *$/;
const FENCE = /^ {0,3}(`{3,}|~{3,})/;

function sourceLines(markdown: string): string[] {
  return markdown
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => line.replace(/\t/g, '    '));
}

function fenceStart(line: string): string | undefined {
  const fence = FENCE.exec(line)?.[1];
  // A backtick fence's info string cannot itself contain backticks.
  return fence?.startsWith('`') && line.trimStart().slice(fence.length).includes('`')
    ? undefined
    : fence;
}

function fenceEnd(line: string, fence: string): boolean {
  const trimmed = line.trim();
  return trimmed.startsWith(fence) && [...trimmed].every((char) => char === fence[0]);
}

/** Read definitions first so references can precede them. Fenced examples stay literal. */
export function markdownDefinitions(markdown: string) {
  const lines = sourceLines(markdown);
  const definitions = new Map<string, string[]>();
  let fence: string | undefined;
  const content: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? '';
    if (fence !== undefined) {
      if (fenceEnd(line, fence)) fence = undefined;
    } else {
      fence = fenceStart(line);
      const def = /^ {0,3}\[\^([\w-]+)\]: *(.*)$/.exec(line);
      if (def?.[1] !== undefined) {
        const paragraphs = [def[2] ?? ''];
        while (lines[i + 1]?.startsWith('    ')) paragraphs.push(lines[++i]?.slice(4) ?? '');
        if (!definitions.has(def[1])) definitions.set(def[1], paragraphs);
        content.push('');
        continue;
      }
    }
    content.push(line);
  }
  return { content: content.join('\n'), definitions };
}

function pipeCells(line: string) {
  const text = line.trim();
  const cells = [''];
  let pipes = 0;
  let finalPipe = false;
  for (const { 0: token, index } of text.matchAll(/\\[\s\S]|\||[^\\|]+|\\/g)) {
    finalPipe = token === '|';
    if (finalPipe) {
      pipes++;
      if (index !== 0) cells.push('');
    } else {
      cells[cells.length - 1] += token === '\\|' ? '|' : token;
    }
  }
  if (finalPipe && text.length > 1) cells.pop();
  return { cells: cells.map((cell) => cell.trim()), pipes };
}

function cellLines(text: string): string[] {
  const lines: string[] = [];
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '\\') i++;
    else if (text[i] === '`') {
      const { length, close } = codeAt(text, i);
      i = (close === -1 ? i : close) + length - 1;
    } else if (text.slice(i, i + 4).toLowerCase() === '<br>') {
      lines.push(text.slice(start, i));
      i += 3;
      start = i + 1;
    }
  }
  lines.push(text.slice(start));
  return lines;
}

function tableBoundary(line: string): boolean {
  return (
    line.trim() === '' ||
    line.trim() === PAGE_BREAK ||
    line.trim() === COLUMN_BREAK ||
    line.trim() === '[TOC]' ||
    HEADING.test(line) ||
    /^ {0,3}>/.test(line) ||
    ITEM.test(line) ||
    RULE.test(line) ||
    fenceStart(line) !== undefined
  );
}

function tableAt(lines: string[], at: number, options: InlineOptions) {
  const first = lines[at] ?? '';
  const second = lines[at + 1] ?? '';
  if (
    (!first.includes('|') && !second.includes('|')) ||
    /^ {4}/.test(first) ||
    /^ {4}/.test(second) ||
    tableBoundary(first)
  )
    return undefined;
  const { cells: header, pipes: headerPipes } = pipeCells(first);
  const { cells: separator, pipes: delimiterPipes } = pipeCells(second);
  if (
    headerPipes + delimiterPipes === 0 ||
    separator.length !== header.length ||
    !separator.every((c) => /^:?-+:?$/.test(c))
  )
    return undefined;
  const align = separator.map((c) =>
    c.endsWith(':')
      ? c.startsWith(':')
        ? 'center'
        : 'right'
      : c.startsWith(':')
        ? 'left'
        : undefined,
  );
  const cells = (row: string[]) =>
    header.map((_, i) => cellLines(row[i] ?? '').map((part) => inlineOf(part, options)));
  const rows = [cells(header)];
  let end = at + 2;
  for (; end < lines.length; end++) {
    const line = lines[end] ?? '';
    if (tableBoundary(line)) break;
    rows.push(cells(pipeCells(line).cells));
  }
  const block: MarkdownTable = { kind: 'table', rows, align };
  return { block, end };
}

/** The blocks Markdown writes, in order. */
export function markdownBlocks(
  markdown: string,
  options: InlineOptions & { paragraphsOnly?: boolean } = {},
): MarkdownBlock[] {
  const lines = sourceLines(markdown);
  const blocks: MarkdownBlock[] = [];
  let pendingBreak: 'pageBreakBefore' | 'columnBreakBefore' | undefined;
  const push = (block: Block) => {
    if (pendingBreak) block[pendingBreak] = true;
    pendingBreak = undefined;
    blocks.push(block);
  };
  const flushBreak = () => {
    if (pendingBreak) {
      push({ style: 'Normal', runs: [] });
      indents = [];
    }
  };
  let open: Open | undefined;
  /** The indents of the list items open, outermost first. */
  let indents: number[] = [];
  let fence: string | undefined;
  const end = () => {
    if (open !== undefined) push(blockOf(open, options));
    open = undefined;
  };
  for (let at = 0; at < lines.length; at++) {
    const line = lines[at] ?? '';
    if (fence !== undefined) {
      if (fenceEnd(line, fence)) {
        fence = undefined;
        continue;
      }
      const text = line.replace(/[\r\n]/g, '');
      push({ style: 'No Spacing', runs: text === '' ? [] : [{ text, font: CODE_FONT }] });
      continue;
    }
    if (line.trim() === '') {
      end();
      continue;
    }
    const fenced = fenceStart(line);
    if (fenced !== undefined) {
      end();
      indents = [];
      fence = fenced;
      continue;
    }
    if (!options.paragraphsOnly) {
      if (line.trim() === PAGE_BREAK || line.trim() === COLUMN_BREAK) {
        end();
        flushBreak();
        pendingBreak = line.trim() === PAGE_BREAK ? 'pageBreakBefore' : 'columnBreakBefore';
        continue;
      }
      if (line.trim() === '[TOC]') {
        end();
        flushBreak();
        blocks.push({ kind: 'toc' });
        continue;
      }
      const table = tableAt(lines, at, options);
      if (table !== undefined) {
        end();
        flushBreak();
        blocks.push(table.block);
        at = table.end - 1;
        continue;
      }
    }
    if (RULE.test(line)) {
      end();
      indents = [];
      continue;
    }
    const heading = HEADING.exec(line);
    if (heading !== null) {
      end();
      indents = [];
      push({
        style: `Heading ${heading[1]?.length ?? 1}`,
        runs: inlineOf(heading[2] ?? '', options),
      });
      continue;
    }
    const item = ITEM.exec(line);
    // A number other than 1 does not start a list in the middle of a paragraph ("in\n2020. Then").
    const interrupts =
      item !== null &&
      !(
        open !== undefined &&
        open.list === undefined &&
        item[3] !== undefined &&
        Number(item[3]) !== 1
      );
    if (item !== null && interrupts) {
      end();
      const indent = item[1]?.length ?? 0;
      while (indents.length > 0 && (indents.at(-1) ?? 0) >= indent) indents.pop();
      const level = Math.min(indents.length, 8);
      indents.push(indent);
      const list: ParagraphList =
        item[3] === undefined
          ? { kind: 'bullet', level }
          : {
              kind: 'number',
              level,
              ...(item[4] === ')' ? { format: '1)' as NumberingFormat } : {}),
            };
      open = { style: 'Normal', list, lines: [item[5] ?? ''] };
      continue;
    }
    if (/^ {0,3}>/.test(line)) {
      const text = line.replace(/^(?:\s*>[ ]?)+/, '');
      if (text.trim() === '') {
        end();
        continue;
      }
      if (open?.style !== 'Quote' || open.list !== undefined) {
        end();
        open = { style: 'Quote', lines: [] };
      }
      open.lines.push(text);
      indents = [];
      continue;
    }
    if (open === undefined) {
      indents = [];
      open = { style: 'Normal', lines: [] };
    }
    open.lines.push(line);
  }
  end();
  flushBreak();
  return blocks;
}

// ─── Writing ────────────────────────────────────────────────────────────────────────────────

type EmittedMark = 'underline' | 'strike' | 'bold' | 'italic';
type Segment = { text: string; marks: EmittedMark[]; code: boolean; raw?: string | undefined };
/** The order marks are opened in, outermost first. */
const ORDER: EmittedMark[] = ['underline', 'strike', 'bold', 'italic'];
const OPEN: Record<string, string> = { underline: '<u>', strike: '~~', bold: '**', italic: '*' };
const CLOSE: Record<string, string> = { underline: '</u>', strike: '~~', bold: '**', italic: '*' };

/** Text as Markdown reads it back as itself. */
export function escaped(text: string, inLink = false): string {
  let out = '';
  for (let i = 0; i < text.length; i++) {
    const c = text[i] ?? '';
    const before = text[i - 1] ?? '';
    const after = text[i + 1] ?? '';
    if (
      c === '\\' ||
      c === '*' ||
      c === '`' ||
      c === '[' ||
      (inLink && c === ']') ||
      (c === '{' && /^\{pages?\}/.test(text.slice(i))) ||
      (c === '_' && !(ALNUM.test(before) && ALNUM.test(after))) ||
      (c === '~' && (before === '~' || after === '~')) ||
      (c === '<' && (/[A-Za-z/]/.test(after) || text.startsWith(EMPHASIS_SEPARATOR, i))) ||
      (c === '&' && /^&#?\w+;/.test(text.slice(i))) ||
      (c === '!' && after === '[')
    ) {
      out += `\\${c}`;
    } else out += c;
  }
  return out;
}

/** A paragraph's text as Markdown's first characters would not take it for a block. */
function escapedStart(body: string): string {
  if (/^[#>+-]/.test(body)) return `\\${body}`;
  const number = /^(\d{1,9})([.)])/.exec(body);
  if (number !== null) return `${number[1]}\\${body.slice(number[1]?.length ?? 0)}`;
  return body;
}

function codeSpan(text: string): string {
  let longest = 0;
  for (const m of text.matchAll(/`+/g)) longest = Math.max(longest, m[0].length);
  const fence = '`'.repeat(longest + 1);
  const pad =
    text.startsWith('`') || text.endsWith('`') || (text.startsWith(' ') && text.endsWith(' '));
  return pad ? `${fence} ${text} ${fence}` : `${fence}${text}${fence}`;
}

/** Runs as Markdown, with the marks it has. */
export function inlineMarkdown(
  runs: Run[],
  objectAt?: (object: DocObject, index: number) => string,
): string {
  let start = 0;
  let out = '';
  while (start < runs.length) {
    let end = start + 1;
    const link = runs[start]?.link;
    while (end < runs.length && runs[end]?.link === link) end++;
    const text = writeInline(runs.slice(start, end), start, objectAt, link !== undefined);
    if (link === undefined || text.trim() === '') out += text;
    else {
      const url = link.replace(/[\\()]/g, '\\$&');
      const leading = text.match(/^\s*/)?.[0] ?? '';
      const trailing = text.match(/\s*$/)?.[0] ?? '';
      out += `${leading}[${text.trim()}](${url})${trailing}`;
    }
    start = end;
  }
  return out;
}

function writeInline(
  runs: Run[],
  start: number,
  objectAt: ((object: DocObject, index: number) => string) | undefined,
  inLink: boolean,
): string {
  const segments: Segment[] = [];
  for (const [index, run] of runs.entries()) {
    const marks = ORDER.filter((m) => run[m] === true);
    const raw = run.object === undefined ? undefined : objectAt?.(run.object, start + index);
    if (raw === '') continue;
    const code = run.font === CODE_FONT;
    const last = segments.at(-1);
    if (
      last !== undefined &&
      last.raw === undefined &&
      raw === undefined &&
      last.code === code &&
      last.marks.join() === marks.join()
    ) {
      last.text += run.text;
    } else segments.push({ text: run.text, marks, code, raw });
  }
  let out = '';
  const stack: EmittedMark[] = [];
  /** White space after the last text, written once the marks around it are known. */
  let pending = '';
  for (const segment of segments) {
    const lead = /^\s*/.exec(segment.text)?.[0] ?? '';
    const core = segment.text.slice(lead.length).trimEnd();
    if (core === '') {
      pending += segment.text;
      continue;
    }
    const trail = segment.text.slice(lead.length + core.length);
    // Close from the top down to the first mark this text does not have; open what it lacks.
    const hadBold = stack.includes('bold');
    const hadItalic = stack.includes('italic');
    const hasBold = segment.marks.includes('bold');
    const hasItalic = segment.marks.includes('italic');
    // Changing emphasis mid-word can merge an opening and a closing run of asterisks.
    const separate =
      pending === '' &&
      lead === '' &&
      (hadBold || hadItalic) &&
      (hasBold || hasItalic) &&
      (hadBold !== hasBold || hadItalic !== hasItalic);
    const keep = separate ? 0 : stack.findIndex((m) => !segment.marks.includes(m));
    let closing = '';
    if (keep !== -1) {
      for (const m of stack.splice(keep).toReversed()) closing += CLOSE[m];
    }
    let opening = '';
    for (const m of segment.marks) {
      if (stack.includes(m)) continue;
      opening += OPEN[m];
      stack.push(m);
    }
    const body = segment.raw ?? (segment.code ? codeSpan(core) : escaped(core, inLink));
    const gap = pending + lead;
    // A delimiter between punctuation inside the span and a word outside it needs a boundary.
    const separateClose =
      closing.endsWith('*') &&
      PUNCT_BEFORE.test(closing.replace(/\*+$/, '') || out.slice(-2)) &&
      TEXT_AFTER.test(gap || opening || body);
    out += closing + (separate || separateClose ? EMPHASIS_SEPARATOR : gap);
    if (opening.startsWith('*') && PUNCT_AFTER.test(body) && TEXT_BEFORE.test(out.slice(-2))) {
      out += EMPHASIS_SEPARATOR;
    }
    out += opening + body;
    pending = trail;
  }
  for (const m of stack.toReversed()) out += CLOSE[m];
  return out + pending;
}

const HEADING_STYLE = /^Heading ([1-6])$/;

/** What Markdown says of a paragraph apart from its text: its kind, list and level. */
function kindOf(p: { style: string; list?: ParagraphList | undefined }): string {
  if (p.list !== undefined) {
    return p.list.kind === 'bullet'
      ? `bullet:${p.list.level}`
      : `number:${p.list.level}:${p.list.format === '1)' ? ')' : '.'}`;
  }
  const heading = HEADING_STYLE.exec(p.style);
  if (heading !== null) return `h${heading[1]}`;
  return p.style === 'Quote' ? 'quote' : 'text';
}

/** A paragraph as Markdown, apart from its list's numbers and indents: what says two are the same. */
export function paragraphKey(
  p: {
    style: string;
    runs?: Run[];
    list?: ParagraphList | undefined;
    pageBreakBefore?: boolean | undefined;
    columnBreakBefore?: boolean | undefined;
  },
  body = inlineMarkdown(p.runs ?? []),
): string {
  return `${p.pageBreakBefore ? PAGE_BREAK : p.columnBreakBefore ? COLUMN_BREAK : ''}${kindOf(p)}|${body}`;
}

/** Styles Markdown writes as a plain paragraph. */
export const PLAIN_STYLES = new Set(['Normal', 'Title', 'Subtitle', 'No Spacing']);

export function paragraphInline(p: Paragraph, objectAt?: ObjectMarkdown): string {
  return inlineMarkdown(
    p.runs ?? [],
    objectAt === undefined ? undefined : (object, index) => objectAt(object, p, index),
  );
}

export function tableMarkdown(table: DocTable, objectAt?: ObjectMarkdown): string {
  const align: (ParagraphAlign | undefined)[] = table.columns.map(() => undefined);
  const rows = tableGrid(table, '', (cell, col, row) => {
    if (row === 0) align[col] = cell.paragraphs[0]?.align;
    return cell.paragraphs
      .map((p) => paragraphInline(p, objectAt).trim().replace(/\|/g, '\\|'))
      .join('<br>');
  });
  const delimiter = align.map((a) =>
    a === 'center' ? ':---:' : a === 'left' ? ':---' : a === 'right' ? '---:' : '---',
  );
  rows.splice(1, 0, delimiter);
  return rows.map((cells) => `| ${cells.join(' | ')} |`).join('\n');
}

/**
 * Blocks as Markdown: list items are on lines next to each other, numbered as
 * the document numbers them (spec/docs/engine.md), each level indented under the one before.
 * Empty paragraphs are left out.
 */
export function docMarkdown(
  blocks: readonly BodyBlock[],
  objectAt?: ObjectMarkdown,
  sheetTable?: (id: string) => string,
): string {
  const out: string[] = [];
  /** Each list level's count, and the column its text starts at. */
  let counts: number[] = [];
  let columns: number[] = [];
  let inList = false;
  const push = (line: string, tight = false) =>
    out.push(out.length === 0 ? line : (tight ? '\n' : '\n\n') + line);
  for (const p of blocks) {
    if (p.kind === 'sheetTable') {
      if (sheetTable) push(sheetTable(p.id));
      inList = false;
      continue;
    }
    if ('kind' in p && (p.kind === 'table' || p.kind === 'toc')) {
      push(p.kind === 'table' ? tableMarkdown(p, objectAt) : '[TOC]');
      inList = false;
      continue;
    }
    if (p.pageBreakBefore || p.columnBreakBefore) {
      push(p.pageBreakBefore ? PAGE_BREAK : COLUMN_BREAK);
      inList = false;
    }
    const body = paragraphInline(p, objectAt);
    const list = p.list;
    if (list === undefined) {
      counts = [];
      columns = [];
    }
    if (body === '' && list === undefined) {
      inList = false;
      continue;
    }
    let line: string;
    if (list !== undefined) {
      const level = list.level;
      counts.length = Math.min(counts.length, level + 1);
      columns.length = Math.min(columns.length, level);
      let indent = 0;
      for (let l = 0; l < level; l++) indent = columns[l] ?? indent + 2;
      let marker = '-';
      if (list.kind === 'number') {
        counts[level] = (counts[level] ?? 0) + 1;
        marker = `${counts[level]}${list.format === '1)' ? ')' : '.'}`;
      }
      columns[level] = indent + marker.length + 1;
      line = `${' '.repeat(indent)}${marker} ${escapedStart(body)}`.trimEnd();
      push(line, inList);
      inList = true;
      continue;
    }
    const heading = HEADING_STYLE.exec(p.style);
    if (heading !== null) line = `${'#'.repeat(Number(heading[1]))} ${body}`.trimEnd();
    else if (p.style === 'Quote') line = `> ${escapedStart(body)}`;
    else line = escapedStart(body);
    push(line);
    inList = false;
  }
  return out.join('');
}

/** One paragraph as Markdown, by itself: a list item unindented, with its own number. */
export function paragraphMarkdown(p: Paragraph, objectAt?: ObjectMarkdown): string {
  const list = p.list;
  if (list === undefined) return docMarkdown([p], objectAt);
  const line = docMarkdown([{ ...p, list: { ...list, level: 0 } }], objectAt);
  const number = list.kind === 'number' ? /^(\d+)[.)]$/.exec(p.label ?? '') : null;
  return number === null ? line : line.replace(/^\d+/m, number[1] ?? '1');
}
