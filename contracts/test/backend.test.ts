// contracts/backend.md and the interfaces it describes (packages/core/src/backend.ts) name the
// same things: each interface and member the doc's tables, code and objects name is in the code,
// as optional as the doc says, and each member the code has is named in the doc.
import { afterAll, describe, expect, test } from 'vitest';

import {
  codeBlocks,
  Doc,
  member,
  members,
  type Named,
  sentence,
  spans,
  table,
  written,
  writtenIn,
  type Written,
} from './markdown.ts';
import { type Members, openSources, variants } from './source.ts';

const doc = new Doc('contracts/backend.md');
const BACKEND = 'packages/core/src/backend.ts';
const SESSION = 'packages/session/src/session.ts';
/** The doc's `interface Backend`, read by the compiler as a file of its own. */
const BLOCK = 'contracts/backend.md.ts';
const backend = doc.section('A backend');
const [block = ''] = codeBlocks(backend, 'ts');
const code = openSources([BACKEND, SESSION], { [BLOCK]: `export {};\n${block}` });
afterAll(() => code[Symbol.dispose]());

const mayKeep = table(doc.section('What a backend may also keep'), 'Member');
const log = doc.section("A workbook's log");
const calls = table(log, 'Call');
const answers = table(log, 'Answer');
const elsewhere = doc.section("A device's copy of a log elsewhere");
const assetsRow = calls.find((row) => row['Call'] === '`assets`')?.['What it does'] ?? '';

/** The interfaces of backend.ts, and the part of the doc that names each one's members. */
const INTERFACES: Record<string, string> = {
  Backend: backend,
  WorkbookLog: log,
  BackendAssets: assetsRow,
  Upstream: elsewhere,
  RemoteBackend: elsewhere,
  CachingBackend: elsewhere,
};

/** What the doc names: its code spans, and the interfaces of its code block. */
const namedInDoc = new Set([...spans(doc.text), ...code.interfaces(BLOCK)]);

/** The members `name` declares: not those it takes from another of the contract's interfaces. */
function declared(name: string): Members {
  const inherited = new Set(
    code
      .bases(BACKEND, name)
      .filter((base) => base in INTERFACES)
      .flatMap((base) => [...code.members(BACKEND, base).keys()]),
  );
  const all = code.members(BACKEND, name);
  return new Map([...all].filter(([key, m]) => m.from === name || !inherited.has(key)));
}

/** What the doc names (`named`) that the code (`has`) has not, or not as optional. */
function unlike(type: string, named: Named[], has: Members): string[] {
  return named.flatMap(({ name, optional }) => {
    const found = has.get(name);
    if (!found) return [`${type}.${name} is in backend.md, not in the code`];
    if (found.optional === optional) return [];
    return [
      `${type}.${name} is ${optional ? '' : 'not '}optional in backend.md, but not in the code`,
    ];
  });
}

/** How an object the doc writes and a type's members differ, both ways and inside. */
function compare(type: string, object: Written, has: Members): string[] {
  const named = [...object].map(([name, m]) => ({ name, optional: m.optional }));
  const problems = unlike(type, named, has);
  for (const [name, m] of has) {
    if (!object.has(name)) problems.push(`${type}.${name} is in the code, not in backend.md`);
    const inner = object.get(name)?.value;
    const shape = m.shape();
    if (inner instanceof Map && shape.kind === 'object') {
      problems.push(...compare(`${type}.${name}`, inner, shape.members));
    }
  }
  return problems;
}

test('every interface of backend.ts is named in backend.md', () => {
  expect(code.interfaces(BACKEND).toSorted()).toEqual(Object.keys(INTERFACES).toSorted());
  const missing = Object.keys(INTERFACES).filter((name) => !namedInDoc.has(name));
  expect(missing, 'interfaces backend.md does not name').toEqual([]);
});

describe.each(Object.keys(INTERFACES))('%s', (name) => {
  test('each of its members is named in backend.md', () => {
    const fromBlock = name === 'Backend' ? [...code.members(BLOCK, name).keys()] : [];
    const documented = new Set([
      ...members(INTERFACES[name] ?? '').map((m) => m.name),
      ...fromBlock,
    ]);
    const missing = [...declared(name).keys()].filter((key) => !documented.has(key));
    expect(missing, `members of ${name} that backend.md does not name`).toEqual([]);
  });

  test('extends only what backend.md names', () => {
    const missing = code.bases(BACKEND, name).filter((base) => !namedInDoc.has(base));
    expect(missing, `interfaces ${name} extends that backend.md does not name`).toEqual([]);
  });
});

test("the doc's interface Backend and its optional members are the code's", () => {
  const fromBlock = [...code.members(BLOCK, 'Backend')].map(([name, m]) => ({
    name,
    optional: m.optional,
  }));
  // `list()`'s `tabs`: members of what `list` answers. The other rows are the backend's own.
  const rows = mayKeep.filter((row) => !row['Member']?.includes("'s"));
  const kept = rows.flatMap((row) => members(row['Member'] ?? ''));
  const unmarked = kept.filter((m) => !m.optional).map((m) => m.name);
  expect(unmarked, 'members the table of optional ones does not mark `?`').toEqual([]);
  expect(unlike('Backend', [...fromBlock, ...kept], code.members(BACKEND, 'Backend'))).toEqual([]);
});

test("the log's calls are the code's, as optional as the doc says", () => {
  const named = calls.flatMap((row) => members(row['Call'] ?? ''));
  expect(unlike('WorkbookLog', named, code.members(BACKEND, 'WorkbookLog'))).toEqual([]);
});

test("a commit's answers are CommitResult's", () => {
  const inDoc = answers.map((row) => writtenIn(row['Answer'] ?? '')[0] ?? new Map());
  const inCode = variants(code.shape(BACKEND, 'CommitResult'));
  expect(inDoc.length, 'answers in backend.md, and in CommitResult').toBe(inCode.length);
  const problems = inCode.flatMap((has) => {
    // An answer is told by its first member: `accepted`, `behind`, `folded` or `refused`.
    const [first = ''] = has.keys();
    const object = inDoc.find((w) => w.has(first));
    if (!object) return [`CommitResult's { ${first} } is not an answer in backend.md`];
    return compare(`{ ${first} }`, object, has);
  });
  expect(problems).toEqual([]);
});

test('the objects backend.md writes are the types', () => {
  // `list(): Promise<WorkbookSummary[]>; // { id, name, … }`, and the optional table's
  // `list()`'s `tabs`, `openedAt`, `lastTab`.
  const summary = written(/WorkbookSummary\[\]>; \/\/ (\{.*\})/.exec(block)?.[1] ?? '');
  const kept = mayKeep
    .filter((row) => row['Member']?.includes("'s"))
    .flatMap((row) => spans(row['Member'] ?? '').slice(1))
    .flatMap((span) => member(span) ?? []);
  for (const { name } of kept) summary?.set(name, { optional: true });

  const objects: [string, Written | undefined][] = [
    ['WorkbookSummary', summary],
    ['Content', writtenIn(sentence(backend, '`Content` is'))[0]],
    ['Accepted', writtenIn(sentence(log, '`Accepted {'))[0]],
  ];
  const problems = objects.flatMap(([type, object]) =>
    object ? compare(type, object, code.members(BACKEND, type)) : [`backend.md writes no ${type}`],
  );
  expect(problems).toEqual([]);
});

test("the options of openWorkbook backend.md names are the session's", () => {
  const span = spans(doc.section('Moving own changes')).find((s) => s.startsWith('openWorkbook('));
  const options = written(span?.slice('openWorkbook('.length, -1) ?? '') ?? new Map();
  const named = [...options].map(([name, m]) => ({ name, optional: m.optional }));
  expect(named.length).toBeGreaterThan(0);
  const has = code.members(SESSION, 'OpenWorkbookOptions');
  expect(unlike('OpenWorkbookOptions', named, has)).toEqual([]);
});
