// help(): the API (api.d.ts), a part of it, a guide, the engine's operations or its functions,
// as text an agent reads. api.d.ts is read here into its declarations and their members, once.

import { functionCatalog } from '@usual-office/core';

import { fail } from './fail.ts';
import { API, GUIDES } from './generated.ts';
import { OPERATION_TYPES, operationSchema, operationSummary } from './ops.ts';

type Member = { name: string; text: string };
type Declaration = {
  name: string;
  kind: 'interface' | 'type' | 'const' | 'function';
  /** Its text, with its doc comment. */
  text: string;
  /** Its doc comment's first sentence. */
  summary: string;
  members: Member[];
  extends: string[];
};

/** The index of the character that closes the bracket at `open`, skipping strings and comments. */
function closing(text: string, open: number): number {
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    const c = text[i];
    if (c === '/' && text[i + 1] === '/') {
      i = text.indexOf('\n', i);
      if (i === -1) return text.length;
      continue;
    }
    if (c === '/' && text[i + 1] === '*') {
      i = text.indexOf('*/', i) + 1;
      continue;
    }
    if (c === "'" || c === '"' || c === '`') {
      const end = text.indexOf(c, i + 1);
      i = end === -1 ? text.length : end;
      continue;
    }
    if (c === '{' || c === '(' || c === '[') depth++;
    if (c === '}' || c === ')' || c === ']') {
      depth--;
      if (depth === 0) return i;
    }
  }
  return text.length;
}

/** Where a statement ends: its `;` at the outermost level. */
function statementEnd(text: string, from: number): number {
  for (let i = from; i < text.length; i++) {
    const c = text[i];
    if (c === '{' || c === '(' || c === '[') {
      i = closing(text, i);
      continue;
    }
    if (c === '/' && text[i + 1] === '*') {
      i = text.indexOf('*/', i) + 1;
      continue;
    }
    if (c === "'" || c === '"') {
      i = text.indexOf(c, i + 1);
      continue;
    }
    if (c === ';') return i + 1;
  }
  return text.length;
}

function firstSentence(doc: string): string {
  const flat = doc
    .replaceAll(/^\s*\/\*\*|\*\/\s*$/g, '')
    .split('\n')
    .map((line) => line.replace(/^\s*\*\s?/, ''))
    .join(' ')
    .replaceAll(/\s+/g, ' ')
    .trim();
  const end = flat.search(/\.(\s|$)/);
  return end === -1 ? flat : flat.slice(0, end + 1);
}

/** The doc comment just before `at` (only whitespace between), and where it starts. */
function docBefore(text: string, at: number): { doc: string; start: number } {
  let i = at;
  while (i > 0 && /\s/.test(text[i - 1] ?? '')) i--;
  if (!text.slice(0, i).endsWith('*/')) return { doc: '', start: at };
  const start = text.lastIndexOf('/**', i);
  if (start === -1) return { doc: '', start: at };
  return { doc: text.slice(start, i), start };
}

/** Text out of an interface's body, by one level of indent. */
const outdent = (s: string) =>
  s
    .split('\n')
    .map((line) => line.replace(/^ {2}/, ''))
    .join('\n');

function readMembers(body: string): Member[] {
  const members: Member[] = [];
  let i = 0;
  while (i < body.length) {
    const rest = body.slice(i);
    const lead = /^\s*/.exec(rest)?.[0].length ?? 0;
    i += lead;
    if (i >= body.length) break;
    if (body.startsWith('/*', i)) {
      i = body.indexOf('*/', i) + 2;
      continue;
    }
    if (body.startsWith('//', i)) {
      const nl = body.indexOf('\n', i);
      i = nl === -1 ? body.length : nl + 1;
      continue;
    }
    const end = statementEnd(body, i);
    const statement = body.slice(i, end);
    const name = /^(?:(?:readonly|get|set)\s+)?([A-Za-z_$][\w$]*)/.exec(statement)?.[1];
    if (name !== undefined) {
      const { doc } = docBefore(body, i);
      const text = outdent(`${doc === '' ? '' : `  ${doc.trim()}\n`}  ${statement}`);
      // A getter and its setter are one member, both given.
      const known = members.find((m) => m.name === name);
      if (known === undefined) members.push({ name, text });
      else known.text = `${known.text}\n${text}`;
    }
    i = end;
  }
  return members;
}

let declarations: Map<string, Declaration> | undefined;

/** api.d.ts's declarations, by name. */
export function apiDeclarations(): Map<string, Declaration> {
  if (declarations !== undefined) return declarations;
  declarations = new Map();
  const pattern = /^(?:declare\s+)?(interface|type|const|function)\s+([A-Za-z_$][\w$]*)/gm;
  for (const match of API.matchAll(pattern)) {
    const kind = match[1] as Declaration['kind'];
    const name = match[2] ?? '';
    const start = match.index;
    let end: number;
    let members: Member[] = [];
    let extendsNames: string[] = [];
    if (kind === 'interface') {
      const open = API.indexOf('{', start);
      end = closing(API, open) + 1;
      members = readMembers(API.slice(open + 1, end - 1));
      const head = API.slice(start, open);
      extendsNames =
        /extends\s+([\w\s,]+)/
          .exec(head)?.[1]
          ?.split(',')
          .map((s) => s.trim()) ?? [];
    } else {
      end = statementEnd(API, start);
    }
    const { doc, start: docStart } = docBefore(API, start);
    declarations.set(name, {
      name,
      kind,
      text: API.slice(docStart, end),
      summary: firstSentence(doc),
      members,
      extends: extendsNames,
    });
  }
  return declarations;
}

/** A member of an interface, its own or one it extends. */
function memberOf(declaration: Declaration, name: string): Member | undefined {
  const own = declaration.members.find((m) => m.name === name);
  if (own !== undefined) return own;
  for (const base of declaration.extends) {
    const found = apiDeclarations().get(base);
    const member = found === undefined ? undefined : memberOf(found, name);
    if (member !== undefined) return member;
  }
  return undefined;
}

/** The names of api.d.ts's types that `text` uses. */
function typesIn(text: string, except: string): Declaration[] {
  const out: Declaration[] = [];
  const all = apiDeclarations();
  for (const word of new Set(text.replaceAll(/\/\*[\s\S]*?\*\//g, '').match(/[A-Z][A-Za-z]+/g))) {
    const found = all.get(word);
    if (found !== undefined && word !== except && found.kind !== 'const') out.push(found);
  }
  return out;
}

/** The longest declaration given in full beside a member; longer ones are named. */
const SHORT = 40;

function guides(): string[] {
  return Object.keys(GUIDES).toSorted();
}

/** A guide's text: `packages/sdk/guides/<name>.md`. */
export function guide(name: string): string {
  const text = GUIDES[name];
  if (text === undefined) {
    fail(`There is no guide "${name}". The guides are: ${guides().join(', ') || 'none yet'}.`);
  }
  return text;
}

/** A declaration in the index: its doc's first sentence, or its first members. */
function indexLine(d: Declaration): string {
  const said =
    d.summary !== ''
      ? d.summary
      : d.members.length > 0
        ? `${d.members
            .slice(0, 8)
            .map((m) => m.name)
            .join(', ')}${d.members.length > 8 ? ', …' : ''}`
        : '';
  return `  ${d.name}${said === '' ? '' : ` — ${said}`}`;
}

function index(): string {
  const all = [...apiDeclarations().values()];
  const globals = all.filter((d) => d.kind === 'const' || d.kind === 'function');
  const types = all.filter((d) => d.kind === 'interface' || d.kind === 'type');
  return [
    'Usual Office scripts. Ask for more with help(topic):',
    '',
    'Globals:',
    ...globals.map(indexLine),
    '',
    'Interfaces and types (help("Range"); one member: help("Range.setFormat")):',
    ...types.map(indexLine),
    '',
    `Guides: ${
      guides().length === 0
        ? 'none yet'
        : guides()
            .map((g) => `help("${g}")`)
            .join(', ')
    }`,
    '',
    'Also: help("api") the whole API; help("ops") the engine\'s operations, help("op:addChart") one\'s fields; help("functions") the functions formulas have, help("function:XLOOKUP") one.',
  ].join('\n');
}

function functionsText(): string {
  const byCategory = new Map<string, string[]>();
  for (const f of functionCatalog()) {
    const list = byCategory.get(f.category) ?? [];
    list.push(f.name);
    byCategory.set(f.category, list);
  }
  return [
    'The functions formulas have, by category (help("function:NAME") gives one):',
    ...[...byCategory].map(([category, names]) => `${category}: ${names.join(', ')}`),
  ].join('\n');
}

function distance(a: string, b: string): number {
  const row = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    let previous = row[0] ?? 0;
    row[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const was = row[j] ?? 0;
      row[j] = Math.min(was + 1, (row[j - 1] ?? 0) + 1, previous + (a[i - 1] === b[j - 1] ? 0 : 1));
      previous = was;
    }
  }
  return row[b.length] ?? 0;
}

/** Every topic, for "did you mean". */
function topics(): string[] {
  const out = ['api', 'ops', 'functions', ...guides()];
  for (const d of apiDeclarations().values()) {
    out.push(d.name);
    for (const m of d.members) out.push(`${d.name}.${m.name}`);
  }
  return out;
}

function unknown(topic: string): never {
  const wanted = topic.toLowerCase();
  const near = topics()
    .map((t) => ({ t, d: distance(wanted, t.toLowerCase()) }))
    .filter(({ t, d }) => d <= Math.max(2, Math.floor(t.length / 3)))
    .toSorted((x, y) => x.d - y.d)
    .slice(0, 3)
    .map(({ t }) => `"${t}"`);
  const member = topics()
    .filter((t) => t.toLowerCase().endsWith(`.${wanted}`))
    .slice(0, 3);
  const said = [...new Set([...member.map((t) => `"${t}"`), ...near])].slice(0, 4);
  return fail(
    `No topic "${topic}".${said.length > 0 ? ` Did you mean ${said.join(' or ')}?` : ''} help() lists them.`,
  );
}

function declarationNamed(name: string): Declaration | undefined {
  const all = apiDeclarations();
  return (
    all.get(name) ?? [...all.values()].find((d) => d.name.toLowerCase() === name.toLowerCase())
  );
}

/** help(topic), as api.d.ts says it. */
export function help(topic?: string): string {
  if (topic === undefined || topic === null || topic.trim() === '') return index();
  const t = topic.trim();
  const lower = t.toLowerCase();
  if (lower === 'api') return API;
  if (lower === 'ops') {
    return [
      'The engine\'s operations, for workbook.ops([...]): rows and columns from 0; "sheet" is a sheet\'s name or ID. help("op:<type>") gives one\'s fields.',
      ...OPERATION_TYPES.map((type) => `${type}: ${operationSummary(type)}`),
    ].join('\n');
  }
  if (lower.startsWith('op:')) {
    const type = t.slice(3).trim();
    const schema =
      operationSchema(type) ??
      operationSchema(OPERATION_TYPES.find((o) => o.toLowerCase() === type.toLowerCase()) ?? '');
    if (schema === undefined) {
      const near = OPERATION_TYPES.map((o) => ({
        o,
        d: distance(o.toLowerCase(), type.toLowerCase()),
      }))
        .filter(({ d }) => d <= 3)
        .toSorted((a, b) => a.d - b.d)
        .slice(0, 3)
        .map(({ o }) => o);
      fail(
        `There is no operation "${type}".${near.length > 0 ? ` Did you mean ${near.map((n) => `"op:${n}"`).join(' or ')}?` : ''} help("ops") lists them.`,
      );
    }
    return JSON.stringify(schema, null, 2);
  }
  if (lower === 'functions') return functionsText();
  if (lower.startsWith('function:')) {
    const name = t.slice('function:'.length).trim().toUpperCase();
    const found = functionCatalog().find((f) => f.name === name);
    if (found === undefined) fail(`There is no function ${name}. help("functions") lists them.`);
    return `${found.syntax}\n${found.description} (${found.category})`;
  }
  const guideText = GUIDES[t] ?? GUIDES[lower];
  if (guideText !== undefined) return guideText;
  const dot = t.indexOf('.');
  if (dot !== -1) {
    const owner = declarationNamed(t.slice(0, dot));
    const member = owner === undefined ? undefined : memberOf(owner, t.slice(dot + 1));
    if (owner === undefined || member === undefined) return unknown(t);
    const used = typesIn(member.text, owner.name);
    return [
      `${owner.name}.${member.name}:`,
      member.text,
      ...used.map((d) =>
        d.text.split('\n').length <= SHORT ? `\n${d.text}` : `\n${d.name}: help("${d.name}")`,
      ),
    ].join('\n');
  }
  const found = declarationNamed(t);
  if (found === undefined) return unknown(t);
  if (found.kind === 'const' || found.kind === 'function') {
    const used = typesIn(found.text, found.name);
    return [found.text, ...used.map((d) => `\n${d.text}`)].join('\n');
  }
  return found.text;
}
