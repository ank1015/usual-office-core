// contracts/embed.md and the embed (packages/embed/src/) name the same things: the options and
// the handle (options.ts), the element's attributes and events (element.ts), the frame's
// messages (protocol.ts), and the backend calls that cross to a frame (remotePort.ts).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { afterAll, expect, test } from 'vitest';

import { codeBlocks, differ, Doc, members, sentence, spans, table, writtenIn } from './markdown.ts';
import { openSources, root, variants } from './source.ts';

const doc = new Doc('contracts/embed.md');
const OPTIONS = 'packages/embed/src/options.ts';
const PROTOCOL = 'packages/embed/src/protocol.ts';
const ELEMENT = 'packages/embed/src/element.ts';
const REMOTE = 'packages/embed/src/remotePort.ts';
const BACKEND = 'packages/core/src/backend.ts';
/** The doc's `type EmbedEditor`, read by the compiler as a file of its own. */
const HANDLE = 'contracts/embed.md.ts';
const [handle = ''] = codeBlocks(doc.section('The handle'), 'ts');
const code = openSources([OPTIONS, PROTOCOL, ELEMENT, REMOTE, BACKEND], {
  [HANDLE]: `export {};\n${handle}`,
});
afterAll(() => code[Symbol.dispose]());

const frame = doc.section("The frame's messages");

/** `'hello'` is `hello`. */
const unquote = (value: unknown) => String(value).trim().replaceAll("'", '');
/** A message as its members tell it apart: `{ id, value }`. */
const keyOf = (keys: Iterable<string>) => `{ ${[...keys].join(', ')} }`;
/** The text in brackets after `start`. */
const bracketed = (text: string, start: string) =>
  new RegExp(`${start} \\(([^)]*)\\)`).exec(text)?.[1] ?? '';
/** The optional members of an interface of backend.ts. */
const optionalOf = (type: string) =>
  [...code.members(BACKEND, type)].filter(([, m]) => m.optional).map(([name]) => name);
/** The members of an interface of backend.ts that are called. */
const callsOf = (type: string) =>
  [...code.members(BACKEND, type)]
    .filter(([, m]) => {
      const shape = m.shape();
      return (shape.kind === 'union' ? shape.of : [shape]).some((s) => s.kind === 'function');
    })
    .map(([name]) => name);
/** A sentence without what is in its brackets. */
const unbracketed = (text: string) => text.replaceAll(/\([^)]*\)/g, '');

test('the options are EmbedOptions', () => {
  const rows = table(doc.section('Options'), 'Option');
  const named = rows.flatMap((r) => members(r['Option'] ?? '')).map((m) => m.name);
  const has = code.members(OPTIONS, 'EmbedOptions');
  expect(differ(doc, 'EmbedOptions', named, has.keys())).toEqual([]);
});

test('the handle is EmbedEditor', () => {
  const named = code.members(HANDLE, 'EmbedEditor');
  const has = code.members(OPTIONS, 'EmbedEditor');
  expect(differ(doc, 'EmbedEditor', named.keys(), has.keys())).toEqual([]);
  const formats = (/export\(format: ([^)]*)\)/.exec(handle)?.[1] ?? '').split('|').map(unquote);
  const exportFormat = code.literals(OPTIONS, 'ExportFormat').map(String);
  expect(differ(doc, 'ExportFormat', formats, exportFormat)).toEqual([]);
});

test("the element's attributes and events are element.ts's", () => {
  const element = doc.section('The element');
  // What is in brackets says what an attribute takes. The first span is the element.
  const attributes = spans(unbracketed(sentence(element, '`<usual-office-workbook>` takes')));
  const observed = code.literals(ELEMENT, 'ATTRIBUTES').map(String);
  expect(differ(doc, 'attributes', attributes.slice(1), observed)).toEqual([]);
  const source = readFileSync(join(root, ELEMENT), 'utf8');
  const fired = [...source.matchAll(/new CustomEvent\('(\w+)'/g)].map((m) => m[1] ?? '');
  const events = spans(unbracketed(sentence(element, 'It fires')));
  expect(differ(doc, 'events', events, fired)).toEqual([]);
});

test("hello and open are protocol.ts's", () => {
  // `{ usualOffice: 'hello' }`, then `{ usualOffice: 'open', options }`.
  const [hello, open] = writtenIn(frame).filter((w) => w.has('usualOffice'));
  const says = (type: string) => {
    const shape = code.members(PROTOCOL, type).get('usualOffice')?.shape();
    return shape?.kind === 'literal' ? String(shape.value) : '?';
  };
  expect([
    ...differ(doc, 'Hello', hello?.keys() ?? [], code.members(PROTOCOL, 'Hello').keys()),
    ...differ(doc, 'Open', open?.keys() ?? [], code.members(PROTOCOL, 'Open').keys()),
    ...differ(
      doc,
      'usualOffice',
      [hello, open].map((w) => unquote(w?.get('usualOffice')?.value)),
      [says('Hello'), says('Open')],
    ),
  ]).toEqual([]);
});

test("the calls to the frame and its messages are protocol.ts's", () => {
  const toFrame = sentence(frame, 'Over the port, to the frame');
  const call = writtenIn(toFrame)[0];
  expect(differ(doc, 'Call', call?.keys() ?? [], code.members(PROTOCOL, 'Call').keys())).toEqual(
    [],
  );
  // `{ id, method, args }`, where `method` is `export`, `run`, …
  const methods = spans(toFrame).slice(2);
  const method = code.literals(PROTOCOL, 'Method').map(String);
  expect(differ(doc, 'Method', methods, method)).toEqual([]);

  const fromDoc = table(frame, 'Message').map((r) =>
    keyOf(writtenIn(r['Message'] ?? '')[0]?.keys() ?? []),
  );
  const fromCode = variants(code.shape(PROTOCOL, 'FromFrame')).map((m) => keyOf(m.keys()));
  expect(differ(doc, 'FromFrame', fromDoc, fromCode)).toEqual([]);
});

test("the optional members a frame is told of are the backend's", () => {
  const backendHas = spans(bracketed(frame, 'the optional members the backend has'));
  expect(differ(doc, 'Backend', backendHas, optionalOf('Backend'))).toEqual([]);
  const sent = code.literals(REMOTE, 'BACKEND_OPTIONAL').map(String);
  expect(differ(doc, 'BACKEND_OPTIONAL', backendHas, sent)).toEqual([]);

  const logHas = spans(bracketed(frame, "the log's optional members it has"));
  expect(differ(doc, 'WorkbookLog', logHas, optionalOf('WorkbookLog'))).toEqual([]);
  const answered = code.literals(REMOTE, 'LOG_OPTIONAL').map(String);
  expect(differ(doc, 'LOG_OPTIONAL', logHas, answered)).toEqual([]);
});

test("the backend's calls that cross to a frame are the backend's", () => {
  const rows = table(frame, 'To the page');
  const said = (message: string) =>
    spans(rows.find((r) => r['To the page'] === `\`${message}\``)?.['What it does'] ?? '');

  // A backend's calls: all but `open` (the `log` call) and `watch` (a subscription).
  const backend = callsOf('Backend').filter((n) => n !== 'open' && n !== 'watch');
  expect(differ(doc, 'Backend', said('{ id, call, args }'), backend)).toEqual([]);
  // A log's: all but `follow` (a subscription) and its disposal (`dispose`), and its assets'.
  const optional = new Set(spans(bracketed(frame, "the log's optional members it has")));
  const log = callsOf('Upstream').filter(
    (n) => n !== 'follow' && !n.startsWith('[') && !optional.has(n),
  );
  const assets = callsOf('BackendAssets').map((name) => `assets.${name}`);
  expect(differ(doc, 'Upstream', said('{ id, call, log, args }'), [...log, ...assets])).toEqual([]);
});
