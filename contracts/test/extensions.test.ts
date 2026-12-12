// contracts/extensions.md and the code it describes name the same things: an extension's members
// and its context's (packages/editor/src/extensions/extension.ts), the built-ins a host may
// replace (registry.ts), chrome and modes, and the `--uo-*` variables of ui/tokens.css.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { afterAll, expect, test } from 'vitest';

import { installed } from '../../packages/editor/src/extensions/registry.ts';
import {
  codeBlocks,
  differ,
  Doc,
  members,
  spans,
  type Table,
  table,
  written,
  writtenIn,
  type Written,
} from './markdown.ts';
import { type Members, openSources, root, variants } from './source.ts';

const doc = new Doc('contracts/extensions.md');
const EXTENSION = 'packages/editor/src/extensions/extension.ts';
const BUILT_INS = 'packages/editor/src/extensions/builtIns.ts';
const HOST = 'packages/editor/src/host.tsx';
const KEYMAP = 'packages/editor/src/keymap/keymap.ts';
const EDITOR = 'packages/editor/src/WorkbookEditor.tsx';
/** The doc's example extension, read by the compiler as a file of its own. */
const EXAMPLE = 'contracts/extensions.md.tsx';
const extension = doc.section('An extension');
const [example = ''] = codeBlocks(extension, 'ts');
const code = openSources([EXTENSION, BUILT_INS, HOST, KEYMAP, EDITOR], { [EXAMPLE]: example });
afterAll(() => code[Symbol.dispose]());

const adds = table(extension, 'Member', 'What it adds');
const context = table(extension, 'Member', 'What it is');

/** What a table says of `member`: its second column. */
function row(rows: Table, member: string): string {
  const found = rows.find((r) => r['Member'] === `\`${member}\``);
  return Object.values(found ?? {})[1] ?? '';
}

/** The names of the members in `text`. */
const names = (text: string) => members(text).map((m) => m.name);

/** How an object the doc writes and a type's members differ: names, and which are optional. */
function compare(type: string, object: Written | undefined, has: Members): string[] {
  if (!object) return [`extensions.md writes no ${type}`];
  const optional = [...object].filter(
    ([name, m]) => has.has(name) && m.optional !== has.get(name)?.optional,
  );
  return [
    ...differ(doc, type, object.keys(), has.keys()),
    ...optional.map(
      ([name, m]) =>
        `${type}: ${name} is ${m.optional ? '' : 'not '}optional in extensions.md, but not in the code`,
    ),
  ];
}

test("an extension's members are the table's and the example's", () => {
  const keys = code.argument(EXAMPLE, 'defineExtension');
  const named = [...adds.flatMap((r) => names(r['Member'] ?? '')), ...keys.keys()];
  const has = code.members(EXTENSION, 'Extension');
  expect(differ(doc, 'Extension', named, has.keys())).toEqual([]);
  // What the example's `on` is told of is what an extension's `on` may be.
  const [on = new Map()] = variants(has.get('on')?.shape() ?? { kind: 'other' });
  expect(differ(doc, 'Extension.on', keys.get('on')?.keys() ?? [], on.keys())).toEqual([]);
});

test("the context's members are the table's", () => {
  const named = context.flatMap((r) => names(r['Member'] ?? ''));
  const has = code.members(EXTENSION, 'ExtensionContext');
  expect(differ(doc, 'ExtensionContext', named, has.keys())).toEqual([]);
  // `commands`: `run(id)`, `list()`, `has(id)`.
  const commands = names(row(context, 'commands'));
  expect(differ(doc, 'Commands', commands, code.members(EXTENSION, 'Commands').keys())).toEqual([]);
  // The kinds `kind` may be.
  const kinds = /its kind \(([^)]*)\)/.exec(row(context, 'book`, `tab`, `kind`, `mode'))?.[1] ?? '';
  const editorKinds = code.literals(HOST, 'EditorKind').map(String);
  expect(differ(doc, 'EditorKind', spans(kinds), editorKinds)).toEqual([]);
});

test('the objects the tables write are the types', () => {
  const [command = new Map()] = variants(code.shape(EXTENSION, 'ExtensionCommand'));
  const keyBinding = code.members(KEYMAP, 'KeyBinding');
  const change = code.members(EXTENSION, 'WorkbookChange');
  expect([
    ...compare('ExtensionCommand', writtenIn(row(adds, 'commands'))[0], command),
    ...compare('KeyBinding', writtenIn(row(adds, 'keys'))[0], keyBinding),
    ...compare('WorkbookChange', writtenIn(row(adds, 'on'))[0], change),
  ]).toEqual([]);
});

test("the editor's handle a panel reaches is the doc's", () => {
  const handle = /editor's\s+handle \(([^)]*)\)/.exec(extension)?.[1] ?? '';
  const has = code.members(EDITOR, 'WorkbookEditorHandle');
  expect(differ(doc, 'WorkbookEditorHandle', spans(handle), has.keys())).toEqual([]);
});

test("the built-ins a host may replace are the editor's", () => {
  const rows = table(doc.section('Built-ins a host may replace'), 'Name');
  const named = rows.flatMap((r) => spans(r['Name'] ?? ''));
  const builtIns = installed([]).map((e) => e.name);
  expect(differ(doc, 'built-ins', named, builtIns)).toEqual([]);
  const builtInName = code.literals(BUILT_INS, 'BuiltInName').map(String);
  expect(differ(doc, 'BuiltInName', named, builtInName)).toEqual([]);
});

test('chrome and modes are the types', () => {
  const chrome = spans(doc.section('Chrome and modes'));
  const parts = written(chrome.find((s) => s.startsWith('{ header')) ?? '');
  expect(compare('EditorChrome', parts, code.members(HOST, 'EditorChrome'))).toEqual([]);
  const modes = (chrome.find((s) => s.startsWith("'edit' |")) ?? '').split('|');
  const named = modes.map((m) => m.trim().replaceAll("'", ''));
  expect(differ(doc, 'EditorMode', named, code.literals(HOST, 'EditorMode').map(String))).toEqual(
    [],
  );
});

/** The variables a cell names: `--uo-text`, `-muted` is `--uo-text-muted`; `-1` to `-8` a range. */
function variables(cell: string): string[] {
  const ranged = cell.replaceAll(
    /`(--uo-[a-z-]+?)(\d+)` to `\1(\d+)`/g,
    (_, base: string, from: string, to: string) => {
      const each: string[] = [];
      for (let n = Number(from); n <= Number(to); n++) each.push(`\`${base}${n}\``);
      return each.join(', ');
    },
  );
  const found: string[] = [];
  let family = '';
  for (const span of spans(ranged)) {
    if (span.startsWith('--uo-')) {
      family = /^--uo-([a-z]+)/.exec(span)?.[1] ?? '';
      found.push(span);
    } else if (span.startsWith('-')) found.push(`--uo-${family}${span}`);
  }
  return found;
}

test('the CSS variables are the ones tokens.css declares', () => {
  const tokens = readFileSync(join(root, 'packages/editor/src/ui/tokens.css'), 'utf8');
  const declared = new Set([...tokens.matchAll(/(--uo-[\w-]+)\s*:/g)].map((m) => m[1] ?? ''));
  const section = doc.section('CSS variables');
  const named = table(section, 'Variables').flatMap((r) => variables(r['Variables'] ?? ''));
  expect(differ(doc, 'tokens.css', named, declared)).toEqual([]);
  // What tokens.css reads and does not declare is what a host sets for every kind's accent.
  const read = [...tokens.matchAll(/var\((--uo-[\w-]+)/g)].map((m) => m[1] ?? '');
  const theme = read.filter((name) => !declared.has(name));
  expect(theme.filter((name) => !declared.has(name.replace('--uo-theme-', '--uo-')))).toEqual([]);
  expect(spans(section)).toContain('--uo-theme-accent');
});
