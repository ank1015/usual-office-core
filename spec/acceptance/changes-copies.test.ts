// spec/changes CHANGE-SAME-004 through the engine's TypeScript interface: random changes of
// every kind, made on one copy of a workbook, applied through `applyChange` to a second copy read
// from its saved form, leave both the same after each change and after every reverse.
import { createHash } from 'node:crypto';

import { expect, test } from 'vitest';

import {
  applyChange,
  Book,
  type BookOp,
  type Change,
  type ChangeHolder,
  type Part,
  type Tab,
  type Time,
} from '../../packages/core/src/book.ts';
import { Canvas, type Op as CanvasOp } from '../../packages/core/src/canvas.ts';
import {
  addAsset,
  CoreError,
  Document,
  type Op as DocOp,
  type Paragraph,
} from '../../packages/core/src/index.ts';
import {
  Access,
  Workbook,
  type Op as SheetOp,
  type PasswordHash,
} from '../../packages/core/src/sheets.ts';

/** A failure names its seed and change: run that seed alone to see it again. */
const SEEDS = [1, 2, 3];
const CHANGES = 250;
/** B is read again from A's saved form after this many changes. */
const REOPEN = 25;
const TIMEZONE = 'Europe/Berlin';

const AUTHORS = [
  { id: 'u1', kind: 'person', name: 'Ana' },
  { id: 'u2', kind: 'person', name: 'Ben' },
  { id: 'a1', kind: 'agent', name: 'Helper' },
] as const;

/** A 1×1 GIF, a document picture's bytes. */
const GIF = Uint8Array.from(atob('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7'), (c) =>
  c.charCodeAt(0),
);

/** xorshift64*, as crates/core/tests/support/random_edits.rs: reproducible from a seed. */
class Rng {
  #state: bigint;
  constructor(seed: number) {
    this.#state = ((BigInt(seed) * 0x9e3779b97f4a7c15n) & 0xffff_ffff_ffff_ffffn) | 1n;
  }
  next(): bigint {
    let x = this.#state;
    x ^= x >> 12n;
    x ^= (x << 25n) & 0xffff_ffff_ffff_ffffn;
    x ^= x >> 27n;
    this.#state = x;
    return (x * 0x2545f4914f6cdd1dn) & 0xffff_ffff_ffff_ffffn;
  }
  below(n: number): number {
    return n <= 0 ? 0 : Number(this.next() % BigInt(n));
  }
  chance(percent: number): boolean {
    return this.below(100) < percent;
  }
  pick<T>(items: readonly T[]): T {
    const item = items[this.below(items.length)];
    if (item === undefined) throw new Error('pick from nothing');
    return item;
  }
  /** A random UUID, as a device gives a change. */
  uuid(): string {
    const hex = Array.from({ length: 32 }, () => this.below(16).toString(16)).join('');
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  }
}

/**
 * A sheet password's SHA-512 verifier, as `protectionHash` makes it, but from a salt the seed
 * gives and with fewer spins than a new protection has, so that unlocking is quick.
 */
function passwordHash(password: string, salt: Buffer): PasswordHash {
  const spinCount = 64;
  let digest = createHash('sha512')
    .update(Buffer.concat([salt, Buffer.from(password, 'utf16le')]))
    .digest();
  for (let i = 0; i < spinCount; i++) {
    const count = Buffer.alloc(4);
    count.writeUInt32LE(i);
    digest = createHash('sha512')
      .update(Buffer.concat([digest, count]))
      .digest();
  }
  return {
    algorithmName: 'SHA-512',
    saltValue: salt.toString('base64'),
    spinCount,
    hashValue: digest.toString('base64'),
  };
}

const zone = new Intl.DateTimeFormat('en-US', { timeZone: TIMEZONE, timeZoneName: 'longOffset' });
/** The workbook timezone's offset at an instant, as the author's device works it out. */
function offsetAt(unixMs: number): number {
  const name = zone.formatToParts(unixMs).find((p) => p.type === 'timeZoneName')?.value ?? '';
  const m = /GMT([+-])(\d\d):(\d\d)/.exec(name);
  return m ? (m[1] === '-' ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3])) : 0;
}
const dayOf = (time: Time) =>
  Math.floor((time.unixMs + time.utcOffsetMinutes * 60_000) / 86_400_000);

/** A workbook's saved form: every engine's JSON. */
type Saved = {
  book: string;
  docs: [string, string][];
  grids: string;
  canvases: [string, string][];
};

/** One copy of the workbook: its engines, and one sheets access per author (CHANGE-SAME-003). */
class Copy {
  readonly docs = new Map<string, Document>();
  readonly canvases = new Map<string, Canvas>();
  readonly accesses = new Map<string, Access>();
  readonly holder: ChangeHolder;
  readonly book: Book;
  readonly grids: Workbook;
  #author = '';

  constructor(book: Book, grids: Workbook) {
    this.book = book;
    this.grids = grids;
    this.holder = {
      book,
      document: (tab) => this.document(tab),
      sheets: () => ({
        apply: (ops, clock, id) => this.#asAuthor(() => grids.apply(ops, clock, id)),
        sheets: () => grids.sheets(),
        lastChange: () => grids.lastChange(),
        setLastChange: (id) => grids.setLastChange(id),
      }),
      canvas: (tab) => this.canvases.get(tab),
    };
  }

  static load(saved: Saved): Copy {
    const copy = new Copy(Book.fromJson(saved.book), Workbook.fromJson(saved.grids));
    for (const [tab, json] of saved.docs) copy.docs.set(tab, Document.fromJson(json));
    for (const [tab, json] of saved.canvases) copy.canvases.set(tab, Canvas.fromJson(json));
    return copy;
  }

  /**
   * A document tab's engine, while the book has the tab: the one kept for it, else a new one (a
   * change that adds a tab creates it). A removed tab's engine is kept for its reverse.
   */
  document(tab: string): Document | undefined {
    if (!this.book.value.tabs.some((t) => t.id === tab && t.kind === 'document')) return undefined;
    let doc = this.docs.get(tab);
    if (!doc) {
      doc = Document.create();
      this.docs.set(tab, doc);
    }
    return doc;
  }

  /** Runs `fn` with the current author's access given to the grids. */
  #asAuthor<T>(fn: () => T): T {
    const mine = this.accesses.get(this.#author) ?? Access.none();
    this.accesses.delete(this.#author);
    const held = this.grids.swapAccess(mine);
    try {
      return fn();
    } finally {
      this.accesses.set(this.#author, this.grids.swapAccess(held));
    }
  }

  apply(change: Change): Change {
    this.#author = change.author.id;
    return applyChange(change, this.holder);
  }

  /** The author unlocks a protected sheet by its password, for their own changes. */
  unlock(author: string, sheet: string, password: string): void {
    this.#author = author;
    this.#asAuthor(() => this.grids.accessProtection(sheet, undefined, password));
  }

  save(): Saved {
    const tabs = this.book.value.tabs;
    return {
      book: this.book.toJson(),
      docs: tabs
        .filter((t) => t.kind === 'document')
        .map((t) => [t.id, this.document(t.id)?.toJson() ?? '']),
      grids: this.grids.toJson(),
      canvases: tabs
        .filter((t) => t.kind === 'canvas' || t.kind === 'html')
        .map((t) => [t.id, this.canvases.get(t.id)?.toJson() ?? '']),
    };
  }

  /** The saved form as named strings, to compare byte for byte. */
  state(): [string, string][] {
    const saved = this.save();
    return [
      ['book', saved.book],
      ...saved.docs.map(([tab, json]): [string, string] => [`document ${tab}`, json]),
      ['grids', saved.grids],
      ...saved.canvases.map(([tab, json]): [string, string] => [`canvas ${tab}`, json]),
    ];
  }

  /** What a reader sees of the sheets: every cell's input, value and display. */
  reader(): [string, string][] {
    return this.grids
      .sheets()
      .map(({ id }): [string, string] => [`cells of ${id}`, JSON.stringify(this.grids.cells(id))]);
  }

  free(): void {
    this.book.free();
    this.grids.free();
    for (const doc of this.docs.values()) doc.free();
    for (const canvas of this.canvases.values()) canvas.free();
    for (const access of this.accesses.values()) access.free();
  }
}

const names = (list: [string, string][]) => list.map(([name]) => name).join(', ');
const field = (o: object, k: string) => (o as Record<string, unknown>)[k];
const shown = (v: unknown) => JSON.stringify(v)?.slice(0, 200);
const bookPart = (...ops: BookOp[]): Part => ({ kind: 'book', ops });
const sheetsPart = (...ops: SheetOp[]): Part => ({ kind: 'sheets', ops });

/** Throws, naming the seed and change, unless both lists of named strings are the same. */
function same(where: string, want: [string, string][], got: [string, string][]): void {
  if (names(want) !== names(got)) {
    throw new Error(`${where}: the copies have ${names(want)} and ${names(got)}`);
  }
  for (const [i, [name, a]] of want.entries()) {
    const b = got[i]?.[1] ?? '';
    if (a === b) continue;
    const paths = differences(JSON.parse(a), JSON.parse(b), name).slice(0, 8);
    throw new Error(`${where}: ${name} differs:\n${paths.join('\n')}`);
  }
}

/** Where two JSON values differ, with each side's value there. */
function differences(a: unknown, b: unknown, path: string): string[] {
  if (typeof a === 'object' && a !== null && typeof b === 'object' && b !== null) {
    const keys = [...new Set([...Object.keys(a), ...Object.keys(b)])];
    const found = keys.flatMap((k) => differences(field(a, k), field(b, k), `${path}.${k}`));
    if (found.length > 0 || JSON.stringify(a) === JSON.stringify(b)) return found;
  } else if (a === b) {
    return [];
  }
  return [`  ${path}: ${shown(a)}\n    ≠ ${shown(b)}`];
}

/** The grids' JSON without the latest change they keep (CHANGE-ENV-003). */
function withoutLastChange(state: [string, string][]): [string, string][] {
  return state.map(([name, json]): [string, string] => {
    if (name !== 'grids') return [name, json];
    const { lastChange: _, ...rest } = JSON.parse(json) as { lastChange?: string };
    return [name, JSON.stringify(rest)];
  });
}

/**
 * The canvases without their history: a reverse, and the reverses a refused change applies, are
 * batches like any other, so they move the revisions on (CANVAS-AGENT-003), name their author as
 * the frames' latest editor (CANVAS-AGENT-001) and save versions (CANVAS-MODEL-018). Every copy
 * keeps the same history: only "as it was before" leaves it out.
 */
function withoutCanvasHistory(state: [string, string][]): [string, string][] {
  return state.map(([name, json]): [string, string] => {
    if (!name.startsWith('canvas')) return [name, json];
    const file = JSON.parse(json) as { revision?: number; frames: Record<string, unknown>[] };
    delete file.revision;
    for (const frame of file.frames) {
      for (const key of ['revision', 'updatedAt', 'updatedBy', 'versions', 'nextVersion']) {
        delete frame[key];
      }
    }
    return [name, JSON.stringify(file)];
  });
}

function refusal(fn: () => unknown): CoreError | undefined {
  try {
    fn();
  } catch (error) {
    if (error instanceof CoreError) return error;
    throw error;
  }
  return undefined;
}

/** The workbook every run starts from: a document, two sheets, a canvas and an HTML tab. */
function original(): Copy {
  const book = Book.from({
    id: 'w1',
    name: 'Plans',
    timezone: TIMEZONE,
    tabs: [
      { id: 'd1', kind: 'document', name: 'Notes' },
      { id: 's1', kind: 'sheet', name: 'Sheet1', sheet: 'sheet-1' },
      { id: 's2', kind: 'sheet', name: 'Sheet2', sheet: 'sheet-2' },
      { id: 'c1', kind: 'canvas', name: 'Board' },
      { id: 'h1', kind: 'html', name: 'Page' },
    ],
  });
  const grids = Workbook.create();
  grids.apply(
    [
      { type: 'addSheet', id: 'sheet-2', name: 'Sheet2' },
      { type: 'setCell', sheet: 'sheet-1', row: 0, col: 0, input: '12' },
      { type: 'setCell', sheet: 'sheet-1', row: 1, col: 0, input: '=A1*2' },
      { type: 'setCell', sheet: 'sheet-2', row: 0, col: 0, input: '=Sheet1!A2+1' },
    ],
    { unixMs: Date.UTC(2026, 2, 27, 8), utcOffsetMinutes: 60 },
    'setup',
  );
  const copy = new Copy(book, grids);
  const ana = AUTHORS[0];
  copy
    .document('d1')
    ?.apply({ type: 'insertText', paragraph: 'p1', at: 0, text: 'Plans for spring' });
  const board = Canvas.create();
  board.apply([{ type: 'addFrame', id: 'F1', page: 'p1', html: '<h1>Board</h1><p>Ideas</p>' }], {
    author: ana,
    at: 1,
  });
  copy.canvases.set('c1', board);
  copy.canvases.set('h1', Canvas.createHtml({ author: ana, at: 1 }));
  return copy;
}

const COLORS = ['#4472C4', '#ED7D31', '#70AD47', null] as const;
const TEXTS = ['a', 'Hello ', 'world', 'é', '42', 'naïve ', 'x y', '🙂'];
const INPUTS = [
  '7',
  '-3.5',
  'apples',
  'TRUE',
  '3/14',
  '12/31',
  '=A1+1',
  '=SUM(A1:C4)',
  '=B2*2',
  '=Sheet1!A1',
  '=RAND()',
  '=RANDBETWEEN(1,100)',
  '=TODAY()',
  '=NOW()',
  '=TODAY()+1',
  '=IF(RAND()>0.5,"hi","lo")',
  '',
];
const SNIPPETS = [
  '<p>one</p>',
  '<div><span>a</span><b>b</b></div>',
  '<h2>Title</h2><p>text</p>',
  '<ul><li>x</li><li>y</li></ul>',
];

/** Makes random changes from what copy A holds now. */
class Changes {
  #n = 0;
  /** Sheets protected (by grid sheet), with their password; a sheet is protected once. */
  readonly protectedSheets = new Map<string, string>();
  /** Who unlocked which protected sheet, in order. */
  readonly unlocks: { author: string; sheet: string; password: string }[] = [];
  /** The password of each protection made, by its hash's JSON. */
  readonly passwords = new Map<string, string>();
  time: Time;
  readonly rng: Rng;
  /** The copy the changes are made on. */
  readonly a: Copy;
  /** A document picture's asset. */
  readonly asset: string;

  constructor(rng: Rng, a: Copy, asset: string) {
    this.rng = rng;
    this.a = a;
    this.asset = asset;
    const unixMs = Date.UTC(2026, 2, 27, 20);
    this.time = { unixMs, utcOffsetMinutes: offsetAt(unixMs) };
  }

  fresh(prefix: string): string {
    return `${prefix}${++this.#n}`;
  }

  next(): Change {
    const rng = this.rng;
    // From a minute to nine hours on: often past midnight, and past the change to summer time.
    const unixMs = this.time.unixMs + (1 + rng.below(540)) * 60_000;
    this.time = { unixMs, utcOffsetMinutes: offsetAt(unixMs) };
    const author = rng.pick(AUTHORS);
    const parts: Part[] = [];
    for (let units = 1 + rng.below(3); units > 0 && parts.length < 3; units--) {
      const kind = rng.below(10);
      if (kind < 2) parts.push(...this.bookUnit());
      else if (kind < 5) parts.push(...this.documentUnit(author.name));
      else if (kind < 8) parts.push(...this.sheetsUnit(author.id));
      else parts.push(...this.canvasUnit());
    }
    // Now and then a part no copy can apply, so the parts before it are reversed.
    const docs = this.tabs().filter((t) => t.kind === 'document');
    if (docs.length > 0 && rng.chance(4)) {
      parts.splice(rng.below(parts.length + 1), 0, {
        kind: 'document',
        tab: rng.pick(docs).id,
        ops: [{ type: 'insertText', paragraph: 'nowhere', at: 0, text: '!' }],
      });
    }
    // A sheet is protected by a change of its own, which its author then unlocks.
    const protect = parts.find(
      (p) =>
        p.kind === 'sheets' &&
        p.ops.some((op) => op.type === 'setSheetProtection' && op.protection.enabled),
    );
    return { id: rng.uuid(), author, time: this.time, parts: protect ? [protect] : parts };
  }

  tabs(): Tab[] {
    return this.a.book.value.tabs;
  }

  bookUnit(): Part[] {
    const rng = this.rng;
    const tabs = this.tabs();
    const tab = rng.pick(tabs);
    switch (rng.below(8)) {
      case 0:
        return [bookPart({ type: 'renameTab', id: tab.id, name: this.fresh('Tab ') })];
      case 1:
        return [bookPart({ type: 'moveTab', id: tab.id, to: rng.below(tabs.length) })];
      case 2: {
        const color = rng.pick(COLORS);
        const parts = [bookPart({ type: 'setTabColor', id: tab.id, color })];
        if (tab.sheet)
          parts.push({ kind: 'sheets', ops: [{ type: 'setSheetColor', sheet: tab.sheet, color }] });
        return parts;
      }
      case 3: {
        const at = tabs.indexOf(tab);
        const near = tabs[at + (rng.chance(50) ? 1 : -1)]?.group;
        const group = rng.chance(30)
          ? null
          : near && rng.chance(60)
            ? near
            : { id: this.fresh('g'), name: this.fresh('Group ') };
        return [bookPart({ type: 'setTabGroup', id: tab.id, group })];
      }
      case 4: {
        const group = tabs.find((t) => t.group)?.group;
        return group
          ? [bookPart({ type: 'renameGroup', id: group.id, name: this.fresh('Group ') })]
          : [bookPart({ type: 'renameBook', name: this.fresh('Plans ') })];
      }
      case 5:
        return [bookPart({ type: 'renameBook', name: this.fresh('Plans ') })];
      case 6: {
        // A new document tab: the book adds it, and its document part gives its content.
        const id = this.fresh('doc');
        return [
          bookPart({
            type: 'addTab',
            tab: { id, kind: 'document', name: this.fresh('Doc ') },
            at: rng.below(tabs.length + 1),
          }),
          {
            kind: 'document',
            tab: id,
            ops: [{ type: 'insertText', paragraph: 'p1', at: 0, text: rng.pick(TEXTS) }],
          },
        ];
      }
      default: {
        // A document tab removed: its content first, so that the reverse gives it back.
        const docs = tabs.filter((t) => t.kind === 'document');
        const gone = docs.length > 1 ? rng.pick(docs) : undefined;
        if (!gone) return [bookPart({ type: 'renameBook', name: this.fresh('Plans ') })];
        return [
          { kind: 'document', tab: gone.id, ops: this.emptied(gone.id) },
          bookPart({ type: 'removeTab', id: gone.id }),
        ];
      }
    }
  }

  /** Operations that leave a document as a new one is. */
  emptied(tab: string): DocOp[] {
    const doc = this.a.document(tab);
    if (!doc) return [];
    const ops: DocOp[] = [];
    if (doc.comments().length > 0) ops.push({ type: 'restoreComments', comments: [] });
    for (const bookmark of doc.view().bookmarks ?? []) {
      ops.push({ type: 'removeBookmark', id: bookmark.id });
    }
    const empty: Paragraph = { id: 'p1', style: 'Normal', runs: [] };
    ops.push({ type: 'setDoc', paragraphs: [empty] });
    return ops;
  }

  documentUnit(author: string): Part[] {
    const rng = this.rng;
    const docs = this.tabs().filter((t) => t.kind === 'document');
    if (docs.length === 0) return [];
    const tab = rng.pick(docs).id;
    const doc = this.a.document(tab);
    if (!doc) return [];
    const view = doc.view();
    const paragraphs = view.blocks.flatMap((b) =>
      b.kind === 'paragraph'
        ? [{ id: b.id, length: (b.runs ?? []).reduce((n, r) => n + r.text.length, 0) }]
        : [],
    );
    const p = rng.pick(paragraphs);
    const at = () => rng.below(p.length + 1);
    const place = () => {
      const q = rng.pick(paragraphs);
      return { paragraph: q.id, at: rng.below(q.length + 1) };
    };
    const span = (): [number, number] => {
      const from = at();
      return [from, from + rng.below(p.length - from + 1)];
    };
    const at0 = this.time.unixMs;
    let op: DocOp;
    switch (rng.below(12)) {
      case 0:
      case 1:
        op = rng.chance(10)
          ? {
              type: 'insertText',
              paragraph: p.id,
              at: at(),
              text: '￼',
              marks: {
                object: {
                  kind: 'picture',
                  format: 'gif',
                  asset: this.asset,
                  width: 12,
                  height: 12,
                },
              },
            }
          : { type: 'insertText', paragraph: p.id, at: at(), text: rng.pick(TEXTS) };
        break;
      case 2: {
        const [from, to] = span();
        op = { type: 'deleteText', paragraph: p.id, from, to };
        break;
      }
      case 3:
        op = { type: 'splitParagraph', paragraph: p.id, at: at(), id: this.fresh('p') };
        break;
      case 4:
        op = { type: 'joinParagraphs', paragraph: rng.pick(paragraphs).id };
        break;
      case 5: {
        const [from, to] = span();
        const marks = rng.pick([
          { bold: rng.chance(70) ? true : null },
          { italic: rng.chance(70) ? true : null },
          { color: rng.chance(70) ? '#C00000' : null },
        ]);
        op = { type: 'formatText', paragraph: p.id, from, to, marks };
        break;
      }
      case 6: {
        const from = place();
        op = {
          type: 'addBookmark',
          bookmark: { id: this.fresh('bm'), name: this.fresh('Mark_'), range: { from, to: from } },
        };
        break;
      }
      case 7: {
        const bookmark = view.bookmarks?.length ? rng.pick(view.bookmarks) : undefined;
        op = bookmark
          ? rng.chance(50)
            ? { type: 'removeBookmark', id: bookmark.id }
            : { type: 'renameBookmark', id: bookmark.id, name: this.fresh('Mark_') }
          : { type: 'insertText', paragraph: p.id, at: at(), text: rng.pick(TEXTS) };
        break;
      }
      case 8:
      case 9: {
        const [from, to] = span();
        op = {
          type: 'addComment',
          id: this.fresh('cm'),
          author,
          text: rng.pick(TEXTS),
          at: at0,
          from: { paragraph: p.id, at: from },
          to: { paragraph: p.id, at: to },
        };
        break;
      }
      case 10: {
        const threads = doc.comments();
        const thread = threads.length > 0 ? rng.pick(threads) : undefined;
        op = thread
          ? {
              type: 'replyComment',
              thread: thread.id,
              id: this.fresh('cm'),
              author,
              text: rng.pick(TEXTS),
              at: at0,
            }
          : { type: 'deleteText', paragraph: p.id, from: 0, to: 0 };
        break;
      }
      default: {
        const messages = doc.comments().flatMap((t) => t.messages.map((m) => m.id));
        op =
          messages.length > 0
            ? { type: 'deleteComment', id: rng.pick(messages) }
            : { type: 'splitParagraph', paragraph: p.id, at: at(), id: this.fresh('p') };
      }
    }
    return [{ kind: 'document', tab, ops: [op] }];
  }

  sheetsUnit(author: string): Part[] {
    const rng = this.rng;
    const tabs = this.tabs();
    const sheetTabs = tabs.filter((t) => t.kind === 'sheet');
    const tab = rng.pick(sheetTabs);
    const sheet = tab.sheet ?? '';
    // The book's and the grids' parts of one change, in either order (CHANGE-BOOK-004).
    const both = (grid: Part, structure: Part) =>
      rng.chance(50) ? [grid, structure] : [structure, grid];
    // Who has not unlocked every protected sheet makes no change to the sheets' structure: one
    // can rewrite a protected sheet's formulas, and its reverse is then refused (see below).
    const guarded = [...this.protectedSheets.keys()].some(
      (s) => !this.unlocks.some((u) => u.author === author && u.sheet === s),
    );
    const choice = rng.below(12);
    switch (guarded && [4, 6, 7].includes(choice) ? 0 : choice) {
      case 0:
      case 1:
      case 2:
      case 3: {
        const ops: SheetOp[] = Array.from({ length: 1 + rng.below(3) }, () => ({
          type: 'setCell',
          sheet,
          row: rng.below(8),
          col: rng.below(6),
          input: rng.pick(INPUTS),
        }));
        return [sheetsPart(...ops)];
      }
      case 4: {
        const axis = rng.chance(50) ? 'Rows' : 'Columns';
        const start = rng.below(6);
        return [
          rng.chance(55)
            ? sheetsPart({ type: `insert${axis}`, sheet, at: start, count: 1 + rng.below(2) })
            : sheetsPart({ type: `delete${axis}`, sheet, start, end: start + rng.below(2) }),
        ];
      }
      case 5: {
        const id = this.fresh('grid-');
        const name = this.fresh('Sheet');
        const last = tabs.findLastIndex((t) => t.kind === 'sheet');
        return [
          sheetsPart({ type: 'addSheet', id, name }),
          bookPart({
            type: 'addTab',
            tab: { id: this.fresh('tab-'), kind: 'sheet', name, sheet: id },
            at: last + 1,
          }),
        ];
      }
      case 6: {
        const name = this.fresh('Sheet');
        return both(
          sheetsPart({ type: 'renameSheet', sheet, name }),
          bookPart({ type: 'renameTab', id: tab.id, name }),
        );
      }
      case 7:
        // A protected sheet is not removed: who had unlocked it could not be read from a file.
        if (sheetTabs.length > 1 && !this.protectedSheets.has(sheet)) {
          return both(
            sheetsPart({ type: 'removeSheet', sheet }),
            bookPart({ type: 'removeTab', id: tab.id }),
          );
        }
        return [sheetsPart({ type: 'setCell', sheet, row: 0, col: 1, input: '=NOW()' })];
      case 8: {
        const hidden = !tab.hidden;
        return both(
          sheetsPart(hidden ? { type: 'hideSheet', sheet } : { type: 'showSheet', sheet }),
          bookPart({ type: 'setTabHidden', id: tab.id, hidden }),
        );
      }
      case 9: {
        if (this.protectedSheets.has(sheet)) {
          // Only who has not unlocked it tries to take its protection off: refused.
          const unlocked = this.unlocks.some((u) => u.sheet === sheet && u.author === author);
          if (!unlocked) {
            return [
              sheetsPart({ type: 'setSheetProtection', sheet, protection: { enabled: false } }),
            ];
          }
          return [sheetsPart({ type: 'setCell', sheet, row: 2, col: 2, input: rng.pick(INPUTS) })];
        }
        // Two protected sheets at most, so that most edits still go through.
        if (this.protectedSheets.size >= 2) {
          return [sheetsPart({ type: 'setCell', sheet, row: 3, col: 0, input: rng.pick(INPUTS) })];
        }
        const password = this.fresh('pw');
        const salt = Buffer.from(Array.from({ length: 16 }, () => rng.below(256)));
        const hash = passwordHash(password, salt);
        this.passwords.set(JSON.stringify(hash), password);
        return [
          sheetsPart({
            type: 'setSheetProtection',
            sheet,
            protection: { enabled: true, allowed: [], password: hash },
          }),
        ];
      }
      case 10: {
        // A sheet moved among the sheets, and its tab to where the tab of the sheet it takes the
        // place of was: the sheet tabs stay in the grids' order.
        const to = rng.below(sheetTabs.length);
        const there = tabs.indexOf(sheetTabs[to] ?? tab);
        return both(
          sheetsPart({ type: 'moveSheet', sheet, to }),
          bookPart({ type: 'moveTab', id: tab.id, to: there }),
        );
      }
      default: {
        const { row, col } = { row: rng.below(6), col: rng.below(4) };
        return [
          sheetsPart(
            { type: 'setCell', sheet, row, col, input: rng.pick(INPUTS) },
            { type: 'setCell', sheet, row: row + 1, col, input: `=${'ABCD'[col]}${row + 1}*2` },
          ),
        ];
      }
    }
  }

  canvasUnit(): Part[] {
    const rng = this.rng;
    const tabs = this.tabs().filter((t) => t.kind === 'canvas' || t.kind === 'html');
    const tab = rng.pick(tabs);
    const canvas = this.a.canvases.get(tab.id);
    if (!canvas) return [];
    const frames = canvas.frames();
    if (tab.kind === 'canvas' && (frames.length === 0 || rng.chance(15))) {
      const op: CanvasOp = {
        type: 'addFrame',
        id: this.fresh('F'),
        page: 'p1',
        html: rng.pick(SNIPPETS),
        x: rng.below(800),
        y: rng.below(800),
      };
      return [{ kind: 'canvas', tab: tab.id, ops: [op] }];
    }
    const frame = rng.pick(frames).id;
    const tree = canvas.elementTree(frame);
    const body = tree.find((e) => e.tag === 'body');
    const elements = tree.filter((e) => !['html', 'head', 'body', 'meta'].includes(e.tag));
    const element = elements.length > 0 ? rng.pick(elements).id : undefined;
    let op: CanvasOp;
    const choice = element ? rng.below(6) : 0;
    if (choice === 0 || !element) {
      const to =
        element && rng.chance(60)
          ? { element, place: rng.pick(['before', 'after', 'first', 'last'] as const) }
          : { element: body?.id ?? 'e1', place: 'last' as const };
      op = { type: 'insertElements', frame, to, html: rng.pick(SNIPPETS) };
    } else if (choice === 1) {
      op = { type: 'replaceElement', frame, element, html: rng.pick(SNIPPETS) };
    } else if (choice === 2) {
      op = { type: 'removeElements', frame, elements: [element] };
    } else if (choice === 3) {
      op = { type: 'setStyle', frame, element, styles: { color: rng.pick(COLORS) } };
    } else if (choice === 4) {
      op = { type: 'setAttribute', frame, element, name: 'title', value: this.fresh('note ') };
    } else {
      op = { type: 'setText', frame, element, index: 0, text: rng.pick(TEXTS) };
    }
    return [{ kind: 'canvas', tab: tab.id, ops: [op] }];
  }
}

for (const seed of SEEDS) {
  test(`[CHANGE-SAME-004] random changes leave two copies the same, and their reverses the start (seed ${seed})`, () => {
    const rng = new Rng(seed);
    const asset = addAsset(GIF, 'gif');
    const a = original();
    let b = Copy.load(a.save());
    const start = withoutLastChange(a.state());
    same(`seed ${seed}, before any change`, start, withoutLastChange(b.state()));
    const changes = new Changes(rng, a, asset);
    const reverses: Change[] = [];
    let refused = 0;
    const days = new Set<number>();

    /** An author unlocks a sheet on both copies, alike: refused on both, or kept on both. */
    const unlock = (where: string, author: string, sheet: string, password: string) => {
      const errorA = refusal(() => a.unlock(author, sheet, password));
      const errorB = refusal(() => b.unlock(author, sheet, password));
      expect(errorB?.message, `${where}: B's unlock`).toBe(errorA?.message);
      const known = changes.unlocks.some((u) => u.author === author && u.sheet === sheet);
      if (!errorA && !known) changes.unlocks.push({ author, sheet, password });
    };

    /**
     * Who protected a sheet unlocks it, on every copy: their access, not the file's. Protecting
     * it again (doing the change again) locks it for them again.
     */
    const unlockProtected = (where: string, change: Change) => {
      for (const part of change.parts) {
        if (part.kind !== 'sheets') continue;
        for (const op of part.ops) {
          if (op.type !== 'setSheetProtection' || !op.protection.enabled) continue;
          const password = changes.passwords.get(JSON.stringify(op.protection.password)) ?? '';
          changes.protectedSheets.set(op.sheet, password);
          unlock(where, change.author.id, op.sheet, password);
        }
      }
    };

    /** Applies a change both copies must take; returns its reverse. */
    const both = (where: string, change: Change): Change => {
      let reverse: Change | undefined;
      const errorA = refusal(() => (reverse = a.apply(change)));
      const errorB = refusal(() => b.apply(change));
      expect(errorA?.message, `${where}: refused on A`).toBeUndefined();
      expect(errorB?.message, `${where}: refused on B`).toBeUndefined();
      same(where, a.state(), b.state());
      same(`${where}, the sheets as read`, a.reader(), b.reader());
      if (!reverse) throw new Error(`${where}: no reverse`);
      return reverse;
    };

    for (let i = 0; i < CHANGES; i++) {
      const where = `seed ${seed}, change ${i}`;
      if (changes.protectedSheets.size > 0 && rng.chance(8)) {
        // Someone else unlocks a protected sheet, now and then by a wrong password.
        const [sheet, password] = rng.pick([...changes.protectedSheets]);
        unlock(where, rng.pick(AUTHORS).id, sheet, rng.chance(75) ? password : 'wrong');
      }
      const change = changes.next();
      days.add(dayOf(change.time));
      const before = a.state();
      let reverse: Change | undefined;
      const errorA = refusal(() => (reverse = a.apply(change)));
      let reverseB: Change | undefined;
      const errorB = refusal(() => (reverseB = b.apply(change)));
      if (errorA || errorB) {
        // Refused on both copies alike, and neither changed but for its canvases' history
        // (CHANGE-ENV-002).
        expect(errorB?.message, `${where}: B's refusal`).toBe(errorA?.message);
        expect(errorB?.code, `${where}: B's refusal`).toBe(errorA?.code);
        same(`${where}, refused, A`, withoutCanvasHistory(before), withoutCanvasHistory(a.state()));
        same(`${where}, refused, B`, withoutCanvasHistory(before), withoutCanvasHistory(b.state()));
        refused++;
      } else {
        expect(JSON.stringify(reverseB), `${where}: the reverses`).toBe(JSON.stringify(reverse));
        unlockProtected(where, change);
        if (reverse && rng.chance(10)) {
          // Undone at once and done again, on both copies (CHANGE-ENV-003).
          const after = a.state();
          const undo = both(`${where}, undone`, reverse);
          const undone = withoutCanvasHistory(withoutLastChange(a.state()));
          same(`${where}, undone`, withoutCanvasHistory(withoutLastChange(before)), undone);
          reverse = both(`${where}, done again`, undo);
          unlockProtected(`${where}, done again`, change);
          const again = withoutCanvasHistory(withoutLastChange(a.state()));
          same(`${where}, done again`, withoutCanvasHistory(withoutLastChange(after)), again);
        }
        if (reverse) reverses.push(reverse);
      }
      same(where, a.state(), b.state());
      same(`${where}, the sheets as read`, a.reader(), b.reader());

      if ((i + 1) % REOPEN === 0) {
        // Another device opens the workbook from its saved form; each author unlocks there what
        // they had unlocked (their access is theirs, not the file's).
        b.free();
        b = Copy.load(a.save());
        for (const { author, sheet, password } of changes.unlocks)
          b.unlock(author, sheet, password);
        for (const copy of [a, b]) copy.grids.setClock(change.time);
        same(`${where}, reopened`, a.state(), b.state());
        same(`${where}, reopened, the sheets as read`, a.reader(), b.reader());
      }
    }

    // Everyone unlocks every protected sheet first: a reverse that puts back what a change did
    // to a protected sheet as a consequence (a renamed sheet's formulas) is refused otherwise.
    for (const [sheet, password] of changes.protectedSheets) {
      for (const { id } of AUTHORS)
        unlock(`seed ${seed}, before the reverses`, id, sheet, password);
    }
    // Every reverse, newest first: the copies stay the same, and end as they started.
    for (const [k, reverse] of reverses.toReversed().entries()) {
      both(`seed ${seed}, reverse ${k} (${reverse.id})`, reverse);
    }
    same(
      `seed ${seed}, after every reverse`,
      withoutCanvasHistory(start),
      withoutCanvasHistory(withoutLastChange(a.state())),
    );

    expect(days.size).toBeGreaterThan(5);
    expect(refused).toBeGreaterThan(0);
    expect(reverses.length).toBeGreaterThan(CHANGES / 2);
    a.free();
    b.free();
  }, 120_000);
}
