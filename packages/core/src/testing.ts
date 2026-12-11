// `@usual-office/core/testing`: fixtures and the engine conformance suite (docs/vision.md,
// Phases 1 and 2), for anyone who builds on the engines or binds one of their own.
//
// The fixtures are the Rust engines' own conformance fixtures (`crates/*/tests/conformance.rs`,
// kept as JSON with `UPDATE_FIXTURES=1`): the same batches the Rust suite runs natively,
// `checkEngine` runs through any TypeScript handle. It returns what failed, so it works under
// any test runner: `expect(checkEngine(fixtures.docs, open)).toEqual([])`.
//
// `testBackend` checks a backend (spec/changes "The backend", Phase 3) the same way:
// `expect(await testBackend(() => myBackend())).toEqual([])`.

import canvas from '../fixtures/conformance/canvas.json' with { type: 'json' };
import docs from '../fixtures/conformance/docs.json' with { type: 'json' };
import sheets from '../fixtures/conformance/sheets.json' with { type: 'json' };
import slides from '../fixtures/conformance/slides.json' with { type: 'json' };
import type {
  Accepted,
  Backend,
  CommitResult,
  Content,
  Snapshot,
  TabSummary,
  Upstream,
  WorkbookLog,
} from './backend.ts';
import {
  applyChange,
  Book,
  type BookValue,
  type Change,
  type Part,
  type PartContext,
  type Time as BookTime,
} from './book.ts';
import type { CheckpointDelta } from './checkpoint.ts';
import { load, unpackCheckpoint } from './index.ts';
import { Document } from './docs.ts';
import { Sheets } from './sheets.ts';

/** One batch of operations, applied as one change. */
export type ConformanceBatch = {
  name: string;
  ops: unknown[];
  /** It creates IDs (or seeds random numbers) from the change's ID. */
  idsFromChange: boolean;
  /** Its result depends on the change's time. */
  readsTime: boolean;
};

/** An engine's conformance fixture. */
export type ConformanceFixture = {
  /** The part kind a change uses for the engine. */
  kind: string;
  /** The native file the batches start from; none starts from a new engine. */
  start: string | null;
  /** Asset bytes by SHA-256 ID, base64. */
  assets: Record<string, string>;
  author: PartContext['author'];
  /** Change `n` is made at `startMs + n * stepMs`. */
  time: { startMs: number; stepMs: number; utcOffsetMinutes: number };
  /** Keys that record edits (revisions, last edited by and when), left out when an undo's
   * content is compared with the content before it. */
  editMetadata: string[];
  batches: ConformanceBatch[];
  links: unknown;
};

/** The four built-in engines' fixtures. */
export const fixtures = {
  docs: docs as ConformanceFixture,
  sheets: sheets as ConformanceFixture,
  canvas: canvas as ConformanceFixture,
  slides: slides as ConformanceFixture,
};

/** What the suite needs of an engine: a change's operations in, its file out. */
export type SuiteEngine = {
  applyPart(ops: readonly unknown[], context: PartContext): { reverse: unknown[] };
  toJson(): string;
  free?(): void;
};

/** Opens an engine from its native file (none: a new one) with the fixture's asset bytes. */
export type OpenEngine = (
  json: string | undefined,
  assets: ReadonlyMap<string, Uint8Array>,
) => SuiteEngine;

/** The asset bytes of a fixture. */
export function fixtureAssets(fixture: ConformanceFixture): Map<string, Uint8Array> {
  return new Map(
    Object.entries(fixture.assets).map(([id, base64]) => [
      id,
      Uint8Array.from(atob(base64), (c) => c.charCodeAt(0)),
    ]),
  );
}

/** A JSON value with keys in order and, unless kept, the edit metadata left out. */
function canonical(json: string, drop: ReadonlySet<string>): string {
  const walk = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(walk);
    if (value && typeof value === 'object') {
      return Object.fromEntries(
        Object.entries(value)
          .filter(([key]) => !drop.has(key))
          .toSorted(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
          .map(([key, v]) => [key, walk(v)]),
      );
    }
    return value;
  };
  return JSON.stringify(walk(JSON.parse(json)));
}

/**
 * Runs the fixture's batches one after another through engines `open` makes, and returns every
 * check that failed (empty when the engine conforms). For each batch:
 *
 * - it applies, and changes the content;
 * - its reverse gives back the content before (edit metadata aside), and the reverse of that
 *   gives the content after again;
 * - the file after it opens to the same file;
 * - two engines opened from the same file, applying it under the same change, end the same and
 *   give the same reverse (decision 0037).
 */
export function checkEngine(fixture: ConformanceFixture, open: OpenEngine): string[] {
  const failures: string[] = [];
  const assets = fixtureAssets(fixture);
  const all = new Set<string>();
  const content = new Set(fixture.editMetadata);
  const time = (n: number): BookTime => ({
    unixMs: fixture.time.startMs + n * fixture.time.stepMs,
    utcOffsetMinutes: fixture.time.utcOffsetMinutes,
  });
  const context = (n: number, changeId: string): PartContext => ({
    author: fixture.author,
    time: time(n),
    changeId,
    accepted: false,
  });
  const json = (engine: SuiteEngine) => engine.toJson();
  const reopen = (file: string) => {
    const engine = open(file, assets);
    try {
      return json(engine);
    } finally {
      engine.free?.();
    }
  };

  let engine: SuiteEngine;
  try {
    engine = open(fixture.start ?? undefined, assets);
  } catch (error) {
    return [`[start] open: refused: ${String(error)}`];
  }
  try {
    for (const [n, batch] of fixture.batches.entries()) {
      const at = `batch ${n} "${batch.name}"`;
      const fail = (check: string, detail = '') =>
        failures.push(`[${at}] ${check}${detail ? `: ${detail}` : ''}`);
      const before = json(engine);
      const change = `conformance-${n}`;
      let reverse: unknown[];
      try {
        reverse = engine.applyPart(batch.ops, context(2 * n, change)).reverse;
      } catch (error) {
        fail('apply', `refused: ${String(error)}`);
        break;
      }
      const after = json(engine);
      if (canonical(before, content) === canonical(after, content)) {
        fail('apply', 'the batch changes no content; a fixture batch must');
      }
      if (canonical(reopen(after), all) !== canonical(after, all)) {
        fail('the file after the batch opens to the same file');
      }

      // Two copies from the same file, the same batch under the same change, end the same.
      const one = open(before, assets);
      const two = open(before, assets);
      try {
        const r1 = one.applyPart(batch.ops, context(2 * n, change)).reverse;
        const r2 = two.applyPart(batch.ops, context(2 * n, change)).reverse;
        if (canonical(json(one), all) !== canonical(json(two), all)) {
          fail('determinism: two copies end differently');
        }
        if (JSON.stringify(r1) !== JSON.stringify(r2)) {
          fail('determinism: two copies give different reverses');
        }
      } catch (error) {
        fail('determinism', `a copy refused: ${String(error)}`);
      } finally {
        one.free?.();
        two.free?.();
      }

      // Undo, then redo, as changes of their own.
      let again: unknown[] | undefined;
      try {
        again = engine.applyPart(reverse, context(2 * n + 1, `${change}-undo`)).reverse;
      } catch (error) {
        fail('apply the reverse', `refused: ${String(error)}`);
      }
      if (again) {
        if (canonical(json(engine), content) !== canonical(before, content)) {
          fail('apply then reverse gives back the content before');
        }
        try {
          engine.applyPart(again, context(2 * n + 1, `${change}-redo`));
          if (canonical(json(engine), content) !== canonical(after, content)) {
            fail('the reverse of the reverse gives the content after the batch again');
          }
        } catch (error) {
          fail('apply the reverse of the reverse', `refused: ${String(error)}`);
        }
      }
    }
  } finally {
    engine.free?.();
  }
  return failures;
}

// ─── The backend conformance suite ───────────────────────────────────────────────────────────

/** Makes a backend for one check. Each check makes its own, and keeps to workbooks it creates. */
export type BackendFactory = () => Backend | Promise<Backend>;

export type BackendCheckOptions = {
  /** How long a check waits, in milliseconds, for a follower to be told. Default: 2000. */
  timeout?: number;
};

/** A check's failure that ends it: what follows would only repeat it. */
class Stop extends Error {}

type Check = {
  backend: Backend;
  /** The backend's log of a workbook, disposed when the check ends. */
  open(id: string): WorkbookLog;
  /** Records a failure, and goes on. */
  fail(detail: string): void;
  /** Records a failure, and ends the check. */
  stop(detail: string): never;
  timeout: number;
};

const author = { id: 'u1', kind: 'person', name: 'Ana' } as const;
const changeTime = { unixMs: 1_765_190_400_000, utcOffsetMinutes: 60 };

/** A workbook of a document tab and a sheet tab, its first content, and changes to make to it. */
class Fixture {
  readonly id: string;
  /** The document tab, the document tab a change adds, and the sheet tab. Tab IDs are unique
   * across workbooks, as the app makes them: a backend may key tabs by their ID alone. */
  readonly doc: string;
  readonly added: string;
  readonly sheet: string;
  readonly book: BookValue;
  readonly contents: Content[];
  readonly #prefix: string;

  constructor(check: string) {
    const unique = crypto.randomUUID();
    this.#prefix = `${check}-${unique.slice(0, 8)}`;
    this.id = `testBackend-${check}-${unique}`;
    this.doc = `${unique}-d1`;
    this.added = `${unique}-d2`;
    this.sheet = `${unique}-s1`;
    this.book = {
      id: this.id,
      name: 'Budget',
      timezone: 'Europe/Berlin',
      tabs: [
        { id: this.doc, kind: 'document', name: 'Notes' },
        { id: this.sheet, kind: 'sheet', name: 'Sheet1', part: 'sheet-1' },
      ],
    };
    using doc = Document.create();
    using grids = Sheets.create();
    this.contents = [
      { of: this.doc, json: doc.toJson() },
      { of: 'sheets', json: grids.toJson() },
    ];
  }

  change(name: string, ...parts: Part[]): Change {
    return { id: `${this.#prefix}-${name}`, author, time: changeTime, parts };
  }
  text(value: string): Part {
    return {
      kind: 'document',
      tab: this.doc,
      ops: [{ type: 'insertText', paragraph: 'p1', at: 0, text: value }],
    };
  }
  cell(row: number, input: string): Part {
    return { kind: 'sheets', ops: [{ type: 'setCell', sheet: 'sheet-1', row, col: 0, input }] };
  }
  renameSheet(name: string): Part[] {
    return [
      { kind: 'book', ops: [{ type: 'renameTab', id: this.sheet, name }] },
      { kind: 'sheets', ops: [{ type: 'renameSheet', sheet: 'sheet-1', name }] },
    ];
  }
  renameBook(name: string): Part {
    return { kind: 'book', ops: [{ type: 'renameBook', name }] };
  }
  /** Adds the second document tab: a change, and its first content as a commit's note gives it. */
  addTab(name: string): { change: Change; created: Content } {
    using doc = Document.create();
    return {
      change: this.change(name, {
        kind: 'book',
        ops: [{ type: 'addTab', tab: { id: this.added, kind: 'document', name: 'More' }, at: 1 }],
      }),
      created: { of: this.added, json: doc.toJson() },
    };
  }
  /** Three changes, the first two made together: text and cells, a renamed sheet, a new tab. */
  three() {
    const c1 = this.change('c1', this.text('Hi'), this.cell(0, '1'));
    const c2 = this.change('c2', this.cell(1, '=A1*2'), ...this.renameSheet('Plan'));
    const c3 = this.addTab('c3');
    return { c1, c2, c3 };
  }
}

/** The workbook as its changes make it, kept beside the backend's to compare with. */
class Model implements Disposable {
  readonly book: Book;
  readonly docs = new Map<string, Document>();
  readonly grids: Sheets;
  readonly changes: Accepted[] = [];

  constructor(fixture: Fixture) {
    this.book = Book.from(fixture.book);
    for (const content of fixture.contents) {
      if (content.of !== 'sheets') this.docs.set(content.of, Document.fromJson(content.json));
    }
    const grids = fixture.contents.find((c) => c.of === 'sheets');
    this.grids = grids ? Sheets.fromJson(grids.json) : Sheets.create();
  }

  get revision(): number {
    return this.changes.at(-1)?.revision ?? 0;
  }

  apply(change: Change, created: Content[] = []): Accepted {
    applyChange(change, holder(this.book, this.docs, this.grids), { accepted: true });
    for (const content of created) this.docs.set(content.of, Document.fromJson(content.json));
    const accepted: Accepted = {
      revision: this.revision + 1,
      change,
      ...(created.length && { created }),
    };
    this.changes.push(accepted);
    return accepted;
  }

  /** Each engine's content now (the book as `book`). */
  contents(): Content[] {
    return [
      { of: 'book', json: this.book.toJson() },
      ...[...this.docs].map(([of, doc]) => ({ of, json: doc.toJson() })),
      { of: 'sheets', json: this.grids.toJson() },
    ];
  }

  [Symbol.dispose](): void {
    this.book.free();
    for (const doc of this.docs.values()) doc.free();
    this.grids.free();
  }
}

const holder = (
  book: Book,
  documents: ReadonlyMap<string, Document>,
  grids: Sheets | undefined,
) => ({
  book,
  document: (tab: string) => documents.get(tab),
  sheets: () => grids,
  canvas: () => undefined,
});

const same = (a: string, b: string) => canonical(a, new Set()) === canonical(b, new Set());
const sameValue = (a: unknown, b: unknown) =>
  same(JSON.stringify(a) ?? 'null', JSON.stringify(b) ?? 'null');
const ids = (accepted: readonly Accepted[]) =>
  accepted.map((a) => `${a.revision}:${a.change.id}`).join(', ') || 'none';
const describe = (result: unknown) => JSON.stringify(result)?.slice(0, 300) ?? String(result);

/** Checks that `got` are exactly the model's changes after `revision`, in order. */
function sameChanges(
  check: Check,
  what: string,
  got: readonly Accepted[] | undefined,
  model: Model,
  revision: number,
): void {
  const want = model.changes.filter((a) => a.revision > revision);
  if (!got) return check.fail(`${what}: undefined, not ${ids(want)}`);
  if (ids(got) !== ids(want)) return check.fail(`${what}: ${ids(got)}, not ${ids(want)}`);
  for (const [i, a] of got.entries()) {
    const w = want[i];
    if (!w) continue;
    if (!sameValue(a.change, w.change)) {
      check.fail(`${what}: change ${a.revision} differs from the one committed`);
    }
    for (const content of w.created ?? []) {
      const kept = a.created?.find((c) => c.of === content.of);
      if (!kept) check.fail(`${what}: change ${a.revision} lacks the created content of its tab`);
      else if (!same(kept.json, content.json)) {
        check.fail(`${what}: change ${a.revision}'s created content differs from the committed`);
      }
    }
  }
}

/** Checks the log's book: its book at `bookRevision` and the changes after it make the model's. */
async function sameBook(check: Check, log: WorkbookLog, model: Model, what: string) {
  const opened = await log.open();
  if (opened.revision !== model.revision) {
    check.fail(`${what}: open() gives revision ${opened.revision}, not ${model.revision}`);
  }
  if (opened.bookRevision > opened.revision || opened.bookRevision < 0) {
    check.fail(`${what}: open() gives bookRevision ${opened.bookRevision} of ${opened.revision}`);
  }
  sameChanges(check, `${what}: open().changes`, opened.changes, model, opened.bookRevision);
  using book = Book.from(opened.book);
  for (const { change } of opened.changes) {
    applyChange(change, holder(book, new Map(), undefined), {
      accepted: true,
      only: (engine) => engine === 'book',
    });
  }
  if (!same(book.toJson(), model.book.toJson())) {
    check.fail(`${what}: open()'s book and the changes after it do not make the latest book`);
  }
}

/** Content as a log gives it: its binary checkpoint when it has one, as unpacked chunks. */
function chunked(content: { checkpoint?: Uint8Array | CheckpointDelta }) {
  const delta =
    content.checkpoint instanceof Uint8Array
      ? unpackCheckpoint(content.checkpoint)
      : content.checkpoint;
  return delta && { manifest: delta.manifest, chunks: new Map(delta.dirty) };
}

/** A document from content as a log gives it: from its checkpoint, or its JSON. */
function openDocument(content: { json: string; checkpoint?: Uint8Array | CheckpointDelta }) {
  const delta = chunked(content);
  return delta
    ? Document.fromCheckpoint(delta.manifest, delta.chunks)
    : Document.fromJson(content.json);
}

/** The grids from content as a log gives it: from its checkpoint, or its JSON. */
function openGrids(content: { json: string; checkpoint?: Uint8Array | CheckpointDelta }) {
  const delta = chunked(content);
  return delta
    ? Sheets.fromCheckpoint(delta.manifest, delta.chunks)
    : Sheets.fromJson(content.json);
}

/** A book's tabs as a list shows them. */
const tabSummaries = (book: BookValue): TabSummary[] =>
  book.tabs.map((t) => ({
    id: t.id,
    name: t.name,
    kind: t.kind,
    ...(t.part && { part: t.part }),
    ...(t.hidden && { hidden: true }),
  }));

/** Checks an engine's content: at its revision, the changes after it make the model's. */
async function sameContent(check: Check, log: WorkbookLog, model: Model, of: string, what: string) {
  const content = await log.content(of);
  if (!content) return check.fail(`${what}: content(${of}) is undefined`);
  if (content.revision > model.revision) {
    check.fail(`${what}: content(${of}) is at revision ${content.revision}, after the latest`);
    return;
  }
  const after = await log.changesAfter(content.revision);
  if (!after) {
    check.fail(`${what}: changesAfter(${content.revision}), content(${of})'s revision: undefined`);
    return;
  }
  const isGrids = of === 'sheets';
  using doc = isGrids ? undefined : openDocument(content);
  using grids = isGrids ? openGrids(content) : undefined;
  using book = Book.from(model.book.value);
  const documents = new Map(doc ? [[of, doc]] : []);
  for (const { change } of after) {
    applyChange(change, holder(book, documents, grids), {
      accepted: true,
      only: (engine) => engine === of,
    });
  }
  const want = isGrids ? model.grids.toJson() : model.docs.get(of)?.toJson();
  const got = (grids ?? doc)?.toJson();
  if (!want || !got || !same(got, want)) {
    check.fail(
      `${what}: content(${of}) at revision ${content.revision} and the changes after it do not make the latest content`,
    );
  }
}

/** Checks the book and every engine's content against the model. */
async function sameWorkbook(check: Check, log: WorkbookLog, model: Model, what: string) {
  await sameBook(check, log, model, what);
  for (const of of [...model.docs.keys(), 'sheets']) await sameContent(check, log, model, of, what);
}

/** Creates the fixture's workbook, or ends the check. */
async function create(check: Check, fixture: Fixture) {
  try {
    return await check.backend.create(fixture.book, fixture.contents);
  } catch (error) {
    return check.stop(`create(): ${String(error)}`);
  }
}

/** Commits, and ends the check unless it is accepted at `revision + 1`. */
async function committed(
  check: Check,
  log: WorkbookLog,
  model: Model,
  changes: { change: Change; created?: Content; history?: { tab: string; entries: unknown[] }[] }[],
) {
  const revision = model.revision;
  const notes = changes.map(({ created, history }) =>
    created || history
      ? { ...(created && { created: [created] }), ...(history && { history }) }
      : undefined,
  );
  const result = await log.commit(
    revision,
    changes.map((c) => c.change),
    notes,
  );
  if (!('accepted' in result) || result.accepted !== revision + 1) {
    check.stop(
      `commit(${revision}) at the latest revision: ${describe(result)}, not accepted at ${revision + 1}`,
    );
  }
  if (
    result.changes &&
    !sameValue(
      result.changes,
      changes.map((c) => c.change),
    )
  ) {
    check.fail(
      `commit(${revision}) at the latest revision moved the changes, with none to move past`,
    );
  }
  for (const { change, created, history } of changes) {
    const accepted = model.apply(change, created ? [created] : []);
    if (history) accepted.history = history;
  }
  return result;
}

/** The lowercase hex SHA-256 of bytes: an asset's ID (CHANGE-ASSET-001). */
async function sha256(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', bytes as Uint8Array<ArrayBuffer>);
  return [...new Uint8Array(digest)].map((x) => x.toString(16).padStart(2, '0')).join('');
}

/** Waits until `done` or the check's timeout. */
async function until(check: Check, done: () => boolean): Promise<boolean> {
  const end = Date.now() + check.timeout;
  while (!done()) {
    if (Date.now() > end) return false;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  return true;
}

const BACKEND_CHECKS: [string, (check: Check) => Promise<void>][] = [
  [
    'create and list',
    async (check) => {
      const fixture = new Fixture('list');
      const summary = await create(check, fixture);
      const want = { id: fixture.id, name: fixture.book.name, revision: 0 };
      const got = { id: summary.id, name: summary.name, revision: summary.revision };
      if (!sameValue(got, want))
        check.fail(`create() answers ${describe(got)}, not ${describe(want)}`);
      if (typeof summary.createdAt !== 'number' || typeof summary.updatedAt !== 'number') {
        check.fail('create() answers a summary without createdAt and updatedAt times');
      } else if (summary.updatedAt < summary.createdAt) {
        check.fail(
          `create() answers createdAt ${summary.createdAt} and updatedAt ${summary.updatedAt}`,
        );
      }
      const listed = (await check.backend.list()).filter((s) => s.id === fixture.id);
      if (listed.length !== 1)
        check.stop(`list() shows the created workbook ${listed.length} times`);
      const [shown] = listed;
      if (shown && !sameValue({ id: shown.id, name: shown.name, revision: shown.revision }, want)) {
        check.fail(`list() shows ${describe(shown)}, not ${describe(want)}`);
      }
    },
  ],
  [
    'delete',
    async (check) => {
      const kept = new Fixture('kept');
      const gone = new Fixture('gone');
      await create(check, kept);
      await create(check, gone);
      await check.backend.delete(gone.id);
      const listed = new Set((await check.backend.list()).map((s) => s.id));
      if (listed.has(gone.id)) check.fail('list() still shows a deleted workbook');
      if (!listed.has(kept.id)) check.fail('deleting a workbook took another from list()');
      const log = check.open(kept.id);
      if ((await log.open()).book.id !== kept.id) check.fail('the workbook kept does not open');
    },
  ],
  [
    'open a created workbook',
    async (check) => {
      const fixture = new Fixture('open');
      await create(check, fixture);
      const log = check.open(fixture.id);
      if (log.id !== fixture.id) check.fail(`open(id).id is ${log.id}, not the workbook's ID`);
      const opened = await log.open();
      if (opened.revision !== 0 || opened.bookRevision !== 0 || opened.changes.length) {
        check.fail(
          `open() gives revision ${opened.revision}, bookRevision ${opened.bookRevision} and ${opened.changes.length} changes, not revision 0`,
        );
      }
      if (!sameValue(opened.book, fixture.book))
        check.fail('open() gives a book other than created');
      for (const content of fixture.contents) {
        const got = await log.content(content.of);
        if (!got) check.fail(`content(${content.of}) is undefined`);
        else if (got.revision !== 0) {
          check.fail(`content(${content.of}) is at revision ${got.revision}, not 0`);
        } else if (!same(got.json, content.json)) {
          check.fail(`content(${content.of}) differs from the content created`);
        }
      }
      if ((await log.content('no-such-tab')) !== undefined) {
        check.fail('content() of a tab the workbook lacks is not undefined');
      }
      const after = await log.changesAfter(0);
      if (!after || after.length)
        check.fail(`changesAfter(0) of a new workbook: ${describe(after)}`);
    },
  ],
  [
    'commit and read back',
    async (check) => {
      const fixture = new Fixture('commit');
      await create(check, fixture);
      using model = new Model(fixture);
      const { c1, c2, c3 } = fixture.three();
      const history = [{ tab: fixture.doc, entries: [{ action: 'Type' }] }];
      const log = check.open(fixture.id);
      await log.open();
      await committed(check, log, model, [{ change: c1 }, { change: c2, history }]);
      await committed(check, log, model, [{ change: c3.change, created: c3.created }]);

      // What was committed reads back, here and through another log of the workbook.
      for (const [what, reader] of [
        ['the committing log', log],
        ['another log', check.open(fixture.id)],
      ] as const) {
        for (const revision of [0, 1, 2, 3]) {
          sameChanges(
            check,
            `${what}: changesAfter(${revision})`,
            await reader.changesAfter(revision),
            model,
            revision,
          );
        }
        const second = (await reader.changesAfter(1))?.[0];
        if (second && !sameValue(second.history, history)) {
          check.fail(`${what}: changesAfter(1) does not give the history its commit noted`);
        }
        const added = await reader.content(fixture.added);
        if (!added) check.fail(`${what}: content() of the tab a change added is undefined`);
        else if (added.revision !== 3) {
          check.fail(
            `${what}: the added tab's content is at revision ${added.revision}, not 3, its change's`,
          );
        } else if (!same(added.json, c3.created.json)) {
          check.fail(`${what}: the added tab's content differs from its commit's created content`);
        }
        await sameWorkbook(check, reader, model, what);
      }
      const summary = (await check.backend.list()).find((s) => s.id === fixture.id);
      if (summary?.revision !== 3) check.fail(`list() shows revision ${summary?.revision}, not 3`);
      if (summary?.name !== fixture.book.name) check.fail(`list() shows name ${summary?.name}`);

      // Another log, opened at the latest revision, commits after them.
      const other = check.open(fixture.id);
      if ((await other.open()).revision !== 3)
        check.fail('another log does not open at revision 3');
      await committed(check, other, model, [
        { change: fixture.change('c4', fixture.renameBook('Plans')) },
      ]);
      await sameWorkbook(check, log, model, 'after another log committed');
      const renamed = (await check.backend.list()).find((s) => s.id === fixture.id);
      if (renamed?.revision !== 4) check.fail(`list() shows revision ${renamed?.revision}, not 4`);
    },
  ],
  [
    'commit behind',
    async (check) => {
      const fixture = new Fixture('behind');
      await create(check, fixture);
      using model = new Model(fixture);
      const { c1, c2 } = fixture.three();
      const log = check.open(fixture.id);
      await log.open();
      await committed(check, log, model, [{ change: c1 }, { change: c2 }]);
      const late = fixture.change('late', fixture.cell(5, 'late'));
      const result: CommitResult = await log.commit(1, [late]);
      if ('behind' in result) {
        sameChanges(check, 'commit(1) behind: { behind }', result.behind, model, 1);
      } else if ('accepted' in result) {
        // A backend may move a change made at an earlier revision past the others and accept it,
        // answering with the change as it put it in the order (CHANGE-LOG-002).
        if (result.accepted !== 3) {
          check.fail(
            `commit(1) behind was accepted at ${result.accepted}, not 3, after the others`,
          );
        }
        const moved = result.changes?.[0];
        if (!moved) {
          check.fail(
            'commit(1) behind was accepted without the changes as the backend put them past the others',
          );
        } else if (moved.id !== late.id) {
          check.fail('commit(1) behind was accepted as another change');
        }
        model.apply(moved ?? late);
      } else if (!('folded' in result)) {
        check.fail(
          `commit(1) behind: ${describe(result)}, not { behind } with the changes after 1`,
        );
      }
      sameChanges(
        check,
        'changesAfter(0) after commit(1) behind',
        await log.changesAfter(0),
        model,
        0,
      );
      await sameBook(check, log, model, 'after commit(1) behind');
      if (log.accepted && !('accepted' in result)) {
        const accepted = await log.accepted([late.id]);
        if (accepted.has(late.id))
          check.fail('accepted() includes the change answered with { behind }');
      }
    },
  ],
  [
    'follow',
    async (check) => {
      const fixture = new Fixture('follow');
      await create(check, fixture);
      using model = new Model(fixture);
      const { c1, c2, c3 } = fixture.three();
      const a = check.open(fixture.id);
      const b = check.open(fixture.id);
      await a.open();
      await b.open();
      const toldA: (readonly Accepted[])[] = [];
      const toldB: (readonly Accepted[])[] = [];
      // The committing log follows too, as a copy does: it may be told of its own changes.
      const stopA = a.follow((accepted) => toldA.push(structuredClone(accepted)));
      const stopB = b.follow((accepted) => toldB.push(structuredClone(accepted)));
      await committed(check, a, model, [{ change: c1 }, { change: c2 }]);
      await committed(check, a, model, [{ change: c3.change, created: c3.created }]);
      if (!(await until(check, () => toldB.flat().length >= 3))) {
        check.fail(
          `another log was told of ${ids(toldB.flat())} after ${check.timeout} ms, not 1 to 3`,
        );
      }
      sameChanges(check, 'what another log was told', toldB.flat(), model, 0);
      const together = toldB.find((call) => call.some((t) => t.change.id === c1.id));
      if (together && !together.some((t) => t.change.id === c2.id)) {
        check.fail('changes committed together were told in separate calls');
      }
      // What the committing log is told of its own changes, if anything, is as they were accepted.
      const own = new Map(model.changes.map((t) => [t.change.id, t.revision]));
      for (const told of toldA.flat()) {
        if (own.get(told.change.id) !== told.revision) {
          check.fail(
            `the committing log was told of change ${told.change.id} at revision ${told.revision}`,
          );
        }
      }
      const seen = toldA.flat().map((t) => t.revision);
      if (seen.some((r, i) => i > 0 && r <= (seen[i - 1] ?? 0))) {
        check.fail(`the committing log was told of its changes out of order: ${seen.join(', ')}`);
      }

      // The other way: the second log commits, the first is told.
      const c4 = fixture.change('c4', fixture.cell(3, 'b'));
      const fromA = toldA.flat().length;
      await committed(check, b, model, [{ change: c4 }]);
      if (
        !(await until(check, () =>
          toldA
            .flat()
            .slice(fromA)
            .some((t) => t.change.id === c4.id),
        ))
      ) {
        check.fail(`the first log was not told of the second's commit after ${check.timeout} ms`);
      }
      const toldOwnB = toldB.flat().filter((t) => t.change.id === c4.id);
      if (toldOwnB.some((t) => t.revision !== 4))
        check.fail('the second log was told of its change at another revision');

      // A log that stopped following is told no more; a third log is the sign the change went out.
      stopB();
      const fromB = toldB.flat().length;
      const c = check.open(fixture.id);
      await c.open();
      const toldC: (readonly Accepted[])[] = [];
      c.follow((accepted) => toldC.push(accepted));
      const c5 = fixture.change('c5', fixture.cell(4, 'c'));
      await committed(check, a, model, [{ change: c5 }]);
      if (!(await until(check, () => toldC.flat().some((t) => t.change.id === c5.id)))) {
        check.fail(`a log that started following later was not told after ${check.timeout} ms`);
      }
      await new Promise((resolve) => setTimeout(resolve, 20));
      if (toldB.flat().length > fromB) check.fail('a log that stopped following was told again');
      stopA();
    },
  ],
  [
    'accepted',
    async (check) => {
      const fixture = new Fixture('accepted');
      await create(check, fixture);
      using model = new Model(fixture);
      const { c1, c2 } = fixture.three();
      const log = check.open(fixture.id);
      if (!log.accepted) return;
      await log.open();
      if ((await log.accepted([c1.id])).size)
        check.fail('accepted() includes a change not committed');
      await committed(check, log, model, [{ change: c1 }, { change: c2 }]);
      const asked = [c1.id, 'never-committed', c2.id];
      const got = await log.accepted(asked);
      const want = new Set([c1.id, c2.id]);
      if (got.size !== want.size || [...want].some((id) => !got.has(id))) {
        check.fail(`accepted(${asked.join(', ')}) answers ${[...got].join(', ') || 'none'}`);
      }
      const other = check.open(fixture.id);
      if (other.accepted && !(await other.accepted([c2.id])).has(c2.id)) {
        check.fail('accepted() of another log of the workbook does not include a committed change');
      }
    },
  ],
  [
    'assets',
    async (check) => {
      const fixture = new Fixture('assets');
      await create(check, fixture);
      const log = check.open(fixture.id);
      const bytes = Uint8Array.from({ length: 300 }, (_, i) => (i * 7) % 256);
      const other = new TextEncoder().encode('Usual Office');
      const want = await sha256(bytes);
      const id = await log.assets.put(bytes);
      if (id !== want)
        check.fail(`put() answers ${id}, not the lowercase hex SHA-256 of the bytes`);
      if ((await log.assets.put(bytes.slice())) !== id)
        check.fail('put() of the same bytes again answers another ID');
      const otherId = await log.assets.put(other);
      if (otherId !== (await sha256(other)))
        check.fail('put() of other bytes answers another ID than their SHA-256');
      for (const [what, reader] of [
        ['', log],
        [' of another log of the workbook', check.open(fixture.id)],
      ] as const) {
        const got = await reader.assets.get(want);
        if (!got || got.length !== bytes.length || got.some((b, i) => b !== bytes[i])) {
          check.fail(`get()${what} does not give the bytes put`);
        }
        const unknown = '0'.repeat(64);
        if ((await reader.assets.get(unknown)) !== undefined)
          check.fail(`get()${what} of an ID never put is not undefined`);
        const has = await reader.assets.has([want, unknown, otherId]);
        if (has.size !== 2 || !has.has(want) || !has.has(otherId)) {
          check.fail(`has()${what} answers ${[...has].join(', ') || 'none'}, not the IDs put`);
        }
      }
    },
  ],
  [
    'fold',
    async (check) => {
      const fixture = new Fixture('fold');
      await create(check, fixture);
      using model = new Model(fixture);
      const { c1, c2, c3 } = fixture.three();
      const log = check.open(fixture.id);
      if (!log.fold) return;
      await log.open();
      await committed(check, log, model, [{ change: c1 }, { change: c2 }]);
      const contents = model.contents();
      await log.fold(2, contents);
      for (const content of contents) {
        if (content.of === 'book') continue;
        const got = await log.content(content.of);
        if (!got) check.fail(`content(${content.of}) after fold(2) is undefined`);
        else if (got.revision !== 2) {
          check.fail(`content(${content.of}) after fold(2) is at revision ${got.revision}, not 2`);
        } else if (!same(got.json, content.json)) {
          check.fail(`content(${content.of}) after fold(2) is not the content folded`);
        }
      }
      await sameWorkbook(check, log, model, 'after fold(2)');
      await sameWorkbook(check, check.open(fixture.id), model, 'another log after fold(2)');
      // Folding takes nothing from the log's commits.
      await committed(check, log, model, [{ change: c3.change, created: c3.created }]);
      await sameWorkbook(check, log, model, 'a commit after fold(2)');
    },
  ],
  [
    'fold checkpoints',
    async (check) => {
      const fixture = new Fixture('checkpoints');
      await create(check, fixture);
      using model = new Model(fixture);
      const { c1, c2, c3 } = fixture.three();
      const log = check.open(fixture.id);
      if (!log.foldCheckpoints) return;
      await log.open();
      await committed(check, log, model, [{ change: c1 }, { change: c2 }]);
      const doc = model.docs.get(fixture.doc);
      if (!doc) return check.stop('the model lacks its document');
      const history = [{ action: 'Type' }];
      await log.foldCheckpoints(2, [
        { of: fixture.doc, checkpoint: doc.checkpointFull(), named: doc.assetIds(), history },
        { of: 'sheets', checkpoint: model.grids.checkpointFull(), named: [] },
      ]);
      for (const target of [fixture.doc, 'sheets']) {
        const got = await log.content(target);
        if (!got) check.fail(`content(${target}) after foldCheckpoints(2) is undefined`);
        else if (got.revision !== 2) {
          check.fail(
            `content(${target}) after foldCheckpoints(2) is at revision ${got.revision}, not 2`,
          );
        }
      }
      const kept = await log.content(fixture.doc);
      if (kept?.history !== undefined && !sameValue(kept.history, history)) {
        check.fail('content() after foldCheckpoints(2) gives a history other than folded');
      }
      await sameWorkbook(check, log, model, 'after foldCheckpoints(2)');
      await sameWorkbook(
        check,
        check.open(fixture.id),
        model,
        'another log after foldCheckpoints(2)',
      );
      await committed(check, log, model, [{ change: c3.change, created: c3.created }]);
      await sameWorkbook(check, log, model, 'a commit after foldCheckpoints(2)');
    },
  ],
  [
    'history',
    async (check) => {
      const fixture = new Fixture('history');
      await create(check, fixture);
      using model = new Model(fixture);
      const log = check.open(fixture.id);
      if (!log.fold) return;
      await log.open();
      const { c1 } = fixture.three();
      await committed(check, log, model, [{ change: c1 }]);
      const history = [{ action: 'Earlier' }, { action: 'Type' }];
      const json = model.docs.get(fixture.doc)?.toJson() ?? '';
      await log.fold(1, [{ of: fixture.doc, json, history }]);
      for (const [what, reader] of [
        ['', log],
        [' of another log', check.open(fixture.id)],
      ] as const) {
        const got = await reader.content(fixture.doc);
        // A log may keep no history; one that keeps it gives back what was folded.
        if (got?.history !== undefined && !sameValue(got.history, history))
          check.fail(`content()${what} after a fold gives a history other than folded`);
      }
    },
  ],
  [
    'versions',
    async (check) => {
      const fixture = new Fixture('versions');
      await create(check, fixture);
      using model = new Model(fixture);
      const log = check.open(fixture.id);
      if (!log.versions || !log.saveVersion) return;
      await log.open();
      if ((await log.versions(fixture.doc)).length)
        check.fail('versions() of a new workbook is not empty');
      const first = fixture.contents.find((c) => c.of === fixture.doc)?.json ?? '';
      const saved = await log.saveVersion(fixture.doc, { json: first });
      const [version] = saved;
      if (saved.length !== 1 || !version || !same(version.json, first))
        check.fail(`saveVersion() answers ${describe(saved)}, not the version saved`);
      else if (typeof version.id !== 'string' || typeof version.at !== 'number')
        check.fail('saveVersion() answers a version without an ID and a time');
      if (!log.fold) return;
      const { c1 } = fixture.three();
      await committed(check, log, model, [{ change: c1 }]);
      const json = model.docs.get(fixture.doc)?.toJson() ?? '';
      await log.fold(1, [{ of: fixture.doc, json, version: true }]);
      for (const [what, reader] of [
        ['', log],
        [' of another log', check.open(fixture.id)],
      ] as const) {
        const listed = (await reader.versions?.(fixture.doc)) ?? [];
        if (
          listed.length !== 2 ||
          !same(listed[0]?.json ?? '', json) ||
          !same(listed[1]?.json ?? '', first)
        ) {
          check.fail(
            `versions()${what} after a fold keeping a version: ${listed.length} versions, not the folded and the saved, newest first`,
          );
        }
      }
      if ((await log.versions('sheets')).length)
        check.fail('versions() of content none was kept of is not empty');
    },
  ],
  [
    'list: tabs and opened',
    async (check) => {
      const fixture = new Fixture('tabs');
      await create(check, fixture);
      using model = new Model(fixture);
      const shown = async () => (await check.backend.list()).find((s) => s.id === fixture.id);
      const created = await shown();
      if (created?.tabs && !sameValue(created.tabs, tabSummaries(fixture.book)))
        check.fail(`list() shows tabs ${describe(created.tabs)}, not the book's`);
      if (created?.tabs) {
        const log = check.open(fixture.id);
        await log.open();
        const { c1, c2, c3 } = fixture.three();
        await committed(check, log, model, [{ change: c1 }, { change: c2 }]);
        await committed(check, log, model, [{ change: c3.change, created: c3.created }]);
        const after = await shown();
        if (!sameValue(after?.tabs, tabSummaries(model.book.value)))
          check.fail(
            `list() after book changes shows tabs ${describe(after?.tabs)}, not the book's`,
          );
      }
      if (!check.backend.opened) return;
      const before = Date.now();
      const tab = fixture.book.tabs.at(-1)?.id;
      await check.backend.opened(fixture.id, tab);
      const opened = await shown();
      if (typeof opened?.openedAt !== 'number' || opened.openedAt < before)
        check.fail(`list() after opened() shows openedAt ${opened?.openedAt}, not the time opened`);
      if (opened?.lastTab !== tab)
        check.fail(`list() after opened(id, ${tab}) shows lastTab ${opened?.lastTab}, not ${tab}`);
    },
  ],
  [
    'watch',
    async (check) => {
      if (!check.backend.watch) return;
      let told = 0;
      const stop = check.backend.watch(() => told++);
      try {
        const fixture = new Fixture('watch');
        await create(check, fixture);
        if (!(await until(check, () => told > 0)))
          check.fail('a watcher is not told of a workbook created');
        using model = new Model(fixture);
        const log = check.open(fixture.id);
        await log.open();
        let at = told;
        await committed(check, log, model, [
          { change: fixture.change('c1', fixture.cell(0, '1')) },
        ]);
        if (!(await until(check, () => told > at)))
          check.fail('a watcher is not told of a change committed');
        at = told;
        await check.backend.delete(fixture.id);
        if (!(await until(check, () => told > at)))
          check.fail('a watcher is not told of a workbook deleted');
        stop();
        at = told;
        await create(check, new Fixture('unwatched'));
        await new Promise((resolve) => setTimeout(resolve, 20));
        if (told > at) check.fail('a watcher that stopped is told of a workbook created');
      } finally {
        stop();
      }
    },
  ],
  [
    'size',
    async (check) => {
      if (!check.backend.size) return;
      const fixture = new Fixture('size');
      await create(check, fixture);
      const size = await check.backend.size(fixture.id);
      if (typeof size !== 'number' || !(size > 0))
        check.fail(`size() of a workbook with content is ${size}`);
    },
  ],
  [
    'upstream: snapshot',
    async (check) => {
      const fixture = new Fixture('snapshot');
      await create(check, fixture);
      using model = new Model(fixture);
      const log = check.open(fixture.id) as Partial<Upstream> & WorkbookLog;
      if (typeof log.snapshot !== 'function' || typeof log.seed !== 'function') return;
      const unknown = check.open(new Fixture('unknown').id) as Upstream;
      if ((await unknown.snapshot()) !== undefined)
        check.fail('snapshot() of an unknown ID is not undefined');
      const { c1, c2, c3 } = fixture.three();
      await committed(check, log, model, [{ change: c1 }, { change: c2 }]);
      await committed(check, log, model, [{ change: c3.change, created: c3.created }]);
      const snapshot = await log.snapshot();
      if (!snapshot) return check.fail('snapshot() of a workbook is undefined');
      sameSnapshot(check, snapshot, model, 'snapshot()');
      await check.backend.delete(fixture.id);
      const deleted = await (check.open(fixture.id) as Upstream).snapshot();
      if (deleted !== undefined) check.fail('snapshot() of a deleted workbook is not undefined');
    },
  ],
  [
    'upstream: seed',
    async (check) => {
      const fixture = new Fixture('seed');
      const log = check.open(fixture.id) as Partial<Upstream> & WorkbookLog;
      if (typeof log.snapshot !== 'function' || typeof log.seed !== 'function') return;
      using model = new Model(fixture);
      const { c1, c2 } = fixture.three();
      model.apply(c1);
      model.apply(c2);
      // The book and each engine's content as created, and the changes after.
      const snapshot: Snapshot = {
        revision: 2,
        book: fixture.book,
        bookRevision: 0,
        contents: fixture.contents.map((c) => ({ ...c, revision: 0 })),
        changes: structuredClone(model.changes),
      };
      if (!(await log.seed(structuredClone(snapshot)))) {
        check.stop('seed() of a workbook the log lacks answers false');
      }
      await sameWorkbook(check, check.open(fixture.id), model, 'a log of a seeded workbook');
      if (await log.seed(structuredClone(snapshot)))
        check.fail('seed() of a workbook the log has answers true');
      const again = await (check.open(fixture.id) as Upstream).snapshot();
      if (!again) check.fail('snapshot() of a seeded workbook is undefined');
      else sameSnapshot(check, again, model, 'snapshot() of a seeded workbook');
      // It goes on from the seeded revision.
      await committed(check, check.open(fixture.id), model, [
        { change: fixture.change('c3', fixture.cell(2, '3')) },
      ]);
    },
  ],
];

/** Checks a snapshot: its book and changes make the latest book, and each content the latest. */
function sameSnapshot(check: Check, snapshot: Snapshot, model: Model, what: string) {
  if (snapshot.revision !== model.revision) {
    check.fail(`${what}: revision ${snapshot.revision}, not ${model.revision}`);
  }
  const at = (revision: number) => snapshot.changes.filter((a) => a.revision > revision);
  using book = Book.from(snapshot.book);
  for (const { change } of at(snapshot.bookRevision)) {
    applyChange(change, holder(book, new Map(), undefined), {
      accepted: true,
      only: (e) => e === 'book',
    });
  }
  if (!same(book.toJson(), model.book.toJson())) {
    check.fail(`${what}: its book and the changes after it do not make the latest book`);
  }
  for (const content of snapshot.contents) {
    if (content.json === undefined) continue;
    const changes = at(content.revision);
    if (changes[0] && changes[0].revision !== content.revision + 1) {
      check.fail(`${what}: lacks the changes after ${content.of}'s revision ${content.revision}`);
      continue;
    }
    const isGrids = content.of === 'sheets';
    using doc = isGrids ? undefined : Document.fromJson(content.json);
    using grids = isGrids ? Sheets.fromJson(content.json) : undefined;
    using b = Book.from(model.book.value);
    const documents = new Map(doc ? [[content.of, doc]] : []);
    for (const { change } of changes) {
      applyChange(change, holder(b, documents, grids), {
        accepted: true,
        only: (e) => e === content.of,
      });
    }
    const want = isGrids ? model.grids.toJson() : model.docs.get(content.of)?.toJson();
    const got = (grids ?? doc)?.toJson();
    if (!want || !got || !same(got, want)) {
      check.fail(
        `${what}: ${content.of}'s content and the changes after it do not make the latest`,
      );
    }
  }
  for (const of of [...model.docs.keys(), 'sheets']) {
    if (!snapshot.contents.some((c) => c.of === of)) check.fail(`${what}: has no content of ${of}`);
  }
}

/**
 * Runs the backend conformance suite: checks that a backend does what the contract in
 * `@usual-office/core/backend` says (spec/changes "The backend"), and returns every check that
 * failed (empty when the backend conforms), each named. Each check makes its own backend with
 * `factory` and keeps to workbooks it creates, so a backend that keeps others' can be checked.
 * It loads the book, document and sheets engines it makes content with.
 *
 * - **create and list:** a created workbook is listed by its ID and name, at revision 0.
 * - **delete:** a deleted workbook is not listed; the others are, and open.
 * - **open a created workbook:** its log opens at revision 0 with the book created, and gives
 *   each engine's content as created, at revision 0.
 * - **commit and read back:** commits at the latest revision are accepted with consecutive
 *   revisions, from one log and then another; `changesAfter(r)` gives exactly the changes after
 *   `r`, in order, with their created content and history; an added tab's created content is its
 *   content at its change's revision; the book and each engine's content, with the changes after
 *   them, make the workbook as its changes do; the list shows the latest revision.
 * - **commit behind:** a commit at an earlier revision is answered with the changes after that
 *   revision (or `{ folded: true }`), and nothing is accepted; or, for a backend that moves own
 *   changes past others', it is accepted as the latest change.
 * - **follow:** a log is told of the changes another log commits, in order, those committed
 *   together in one call; a log told of its own changes is told them as accepted; a log that
 *   stopped following is told no more.
 * - **accepted** (when the log has it): which of the given change IDs were accepted.
 * - **assets:** `put` answers the lowercase hex SHA-256 of the bytes, `get` gives them back,
 *   through another log of the workbook too, and `has` answers the IDs held.
 * - **fold** (when the log has it): content folded at a revision is each engine's content after,
 *   at that revision; the workbook still opens and takes commits.
 * - **fold checkpoints** (when the log has `foldCheckpoints`): content folded as binary
 *   checkpoints is each engine's content after, at that revision, given as a checkpoint or JSON;
 *   the history folded with it is given back if the log keeps history.
 * - **history** (when the log has `fold`): a log that gives a content's history gives the one
 *   folded with it.
 * - **versions** (when the log has `versions` and `saveVersion`): a version saved is listed, and
 *   one a fold keeps (`version: true`) before it, newest first, through another log too.
 * - **list: tabs and opened:** a list that shows tabs shows the book's, after its changes too;
 *   after `opened`, when the backend has it, the list shows when.
 * - **watch** (when the backend has it): a watcher is told of a workbook created, a change
 *   committed and a workbook deleted, and not once it stopped.
 * - **size** (when the backend has it): a workbook with content takes bytes.
 * - **upstream: snapshot, seed** (when the log has `snapshot` and `seed`): the snapshot of an
 *   unknown ID is undefined, a workbook's makes the workbook; `seed` starts a workbook another
 *   log opens and commits to, and seeding it again answers false.
 */
export async function testBackend(
  factory: BackendFactory,
  options: BackendCheckOptions = {},
): Promise<string[]> {
  await load({ engines: ['book', 'docs', 'sheets'] });
  const failures: string[] = [];
  for (const [name, run] of BACKEND_CHECKS) {
    const logs: WorkbookLog[] = [];
    const fail = (detail: string) => {
      failures.push(`[${name}] ${detail}`);
    };
    try {
      const backend = await factory();
      await run({
        backend,
        open: (id) => {
          const log = backend.open(id);
          logs.push(log);
          return log;
        },
        fail,
        stop: (detail) => {
          fail(detail);
          throw new Stop(detail);
        },
        timeout: options.timeout ?? 2000,
      });
    } catch (error) {
      if (!(error instanceof Stop))
        fail(`threw: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      for (const log of logs) {
        try {
          await log[Symbol.asyncDispose]();
        } catch (error) {
          fail(`disposing a log threw: ${String(error)}`);
        }
      }
    }
  }
  return failures;
}
