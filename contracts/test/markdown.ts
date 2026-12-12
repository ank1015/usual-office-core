// What a contract written in Markdown says: its sections, their tables and code blocks, and the
// members its code spans name (`opened?(id, tab?)`, `{ id, value }`).

import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { root } from './source.ts';

/** A contract's text, by heading. */
export class Doc {
  readonly name: string;
  readonly text: string;

  constructor(file: string) {
    this.name = file;
    this.text = readFileSync(join(root, file), 'utf8');
  }

  /** The text under `heading`, its subsections' included, up to the next heading of its level. */
  section(heading: string): string {
    const lines = this.text.split('\n');
    const start = lines.findIndex(
      (line) => /^#+ /.test(line) && line.replace(/^#+ /, '') === heading,
    );
    if (start < 0) throw new Error(`${this.name} has no section "${heading}".`);
    const level = /^#+/.exec(lines[start] ?? '')?.[0].length ?? 0;
    const end = lines.findIndex(
      (line, i) => i > start && /^#+ /.test(line) && (/^#+/.exec(line)?.[0].length ?? 0) <= level,
    );
    return lines.slice(start + 1, end < 0 ? undefined : end).join('\n');
  }
}

/** A table: its rows, each cell by its column's heading. */
export type Table = Record<string, string>[];

/** The tables in `text`. */
export function tables(text: string): Table[] {
  const found: Table[] = [];
  const lines = text.split('\n');
  for (let i = 0; i < lines.length; i++) {
    if (!lines[i]?.startsWith('|') || !/^\|[\s|:-]+\|$/.test(lines[i + 1] ?? '')) continue;
    const head = cells(lines[i] ?? '');
    const rows: Table = [];
    for (i += 2; lines[i]?.startsWith('|'); i++) {
      const row = cells(lines[i] ?? '');
      rows.push(Object.fromEntries(head.map((name, n) => [name, row[n] ?? ''])));
    }
    found.push(rows);
  }
  return found;
}

/** The table in `text` whose columns are headed `columns`, the first of them at least. */
export function table(text: string, ...columns: string[]): Table {
  const found = tables(text).find((t) =>
    columns.every((column, i) => t[0] && Object.keys(t[0])[i] === column),
  );
  if (!found) throw new Error(`No table has the columns ${columns.join(', ')}.`);
  return found;
}

/** A table row's cells; `\|` is a `|` inside one. */
function cells(line: string): string[] {
  return line
    .slice(1, -1)
    .split(/(?<!\\)\|/)
    .map((cell) => cell.trim().replaceAll('\\|', '|'));
}

/** The code blocks in `text` written in `language`. */
export function codeBlocks(text: string, language: string): string[] {
  return [...text.matchAll(/^```(\w*)\n([\s\S]*?)^```$/gm)]
    .filter((m) => m[1] === language)
    .map((m) => m[2] ?? '');
}

/** The inline code spans in `text`, outside code blocks. */
export function spans(text: string): string[] {
  const prose = text.replaceAll(/^```[\s\S]*?^```$/gm, '');
  return [...prose.matchAll(/`([^`]+)`/g)].map((m) => m[1] ?? '');
}

/** A member a code span names: `opened?(id, tab?)` is `opened`, optional, called. */
export type Named = { name: string; optional: boolean };

/** The member a span names, if it names one: `size?(id)`, `list()`, `assets`, `[Symbol.x]()`. */
export function member(span: string): Named | undefined {
  const m = /^(\[Symbol\.\w+\]|[A-Za-z_$][\w$]*)(\?)?(\(.*\))?$/.exec(span);
  return m?.[1] ? { name: m[1], optional: m[2] === '?' } : undefined;
}

/** The members the spans of `text` name. */
export function members(text: string): Named[] {
  return spans(text).flatMap((span) => member(span) ?? []);
}

/** An object as a span writes it: `{ id, value? }`, `{ usualOffice: 'open', options }`. */
export type Written = Map<string, { optional: boolean; value?: string | Written }>;

/** The object a span writes, if it writes one; `Name { … }` is the object `{ … }`. */
export function written(span: string): Written | undefined {
  const m = /^(?:\w+ )?\{(.*)\}$/.exec(span.trim());
  if (!m) return undefined;
  const object: Written = new Map();
  for (const part of split(m[1] ?? '')) {
    const [, name, optional, value] = /^([\w$]+)(\?)?(?::\s*(.+))?$/.exec(part.trim()) ?? [];
    if (!name) throw new Error(`"${part}" in \`${span}\` is not a member.`);
    const inner = value === undefined ? undefined : (written(value) ?? value);
    object.set(name, {
      optional: optional === '?',
      ...(inner === undefined ? {} : { value: inner }),
    });
  }
  return object;
}

/** `a, b: { c, d }, e` at its top level's commas. */
function split(text: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let part = '';
  for (const c of text) {
    if (c === '{' || c === '(' || c === '[') depth++;
    if (c === '}' || c === ')' || c === ']') depth--;
    if (c === ',' && depth === 0) {
      parts.push(part);
      part = '';
    } else part += c;
  }
  return [...parts, part].filter((p) => p.trim() !== '');
}

/** The objects the spans of `text` write. */
export function writtenIn(text: string): Written[] {
  return spans(text).flatMap((span) => written(span) ?? []);
}

/** The sentence of `text` that starts with `start`, up to its full stop. */
export function sentence(text: string, start: string): string {
  const at = text.indexOf(start);
  if (at < 0) throw new Error(`No sentence says "${start}".`);
  const rest = text.slice(at);
  const end = /\.(\s|$)/.exec(rest.replaceAll(/`[^`]*`/g, (s) => '_'.repeat(s.length)));
  return rest.slice(0, end ? end.index : undefined);
}

/** The names `doc` gives and the code has not, and the other way, each said as a problem. */
export function differ(
  doc: Doc,
  type: string,
  named: Iterable<string>,
  code: Iterable<string>,
): string[] {
  const inDoc = new Set(named);
  const inCode = new Set(code);
  return [
    ...[...inDoc]
      .filter((n) => !inCode.has(n))
      .map((n) => `${type}: ${n} is in ${doc.name}, not in the code`),
    ...[...inCode]
      .filter((n) => !inDoc.has(n))
      .map((n) => `${type}: ${n} is in the code, not in ${doc.name}`),
  ];
}
