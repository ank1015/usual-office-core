// A workbook's structure and the change every tab's edits travel in (spec/changes, decisions
// 0037 and 0041). `Book` keeps the tabs, their names, groups, colours and hidden state, the
// workbook's name and timezone; `applyChange` applies a change's parts to their engines in
// order, all or none, and returns its reverse. A part is open: its `kind` names an engine, and
// any engine a holder gives for that kind applies it (`PartEngine`).

import initBook, {
  initSync as initBookSync,
  BookModel as WasmBook,
  checkChange as wasmCheckChange,
  hashAsset as wasmBookHashAsset,
  type Book as BookBook,
  type BookAuthor,
  type BookGroup,
  type BookOp,
  type BookTab,
  type BookTime,
} from '../wasm-book/usual_wasm_book.js';
import type { CanvasOp } from '../wasm-canvas/usual_wasm_canvas.js';
import type { Op as DocOp } from '../wasm-docs/usual_wasm_docs.js';
import type { SheetOp } from '../wasm-sheets/usual_wasm_sheets.js';
import type { SlidesOp } from '../wasm-slides/usual_wasm_slides.js';
import { registerAssetHasher } from './assets.ts';
import { call, CoreError } from './errors.ts';
import { parseJson, toJson } from './json.ts';

/** One engine's operations in a change (CHANGE-ENV-001), whatever its kind. */
export type AnyPart = {
  /** `book`, or the kind of the engine (`document`, `sheets`, or one of a host's own). */
  kind: string;
  /** The tab, for an engine that backs one tab; none for `book` and for a shared engine. */
  tab?: string;
  ops: readonly unknown[];
  /** The revisions the author read, by object (SLIDES-AGENT-004, the canvas's frames). */
  ifRevision?: Record<string, number>;
};

/** A part for one of the built-in engines, its operations typed. */
export type BookPart =
  | { kind: 'book'; ops: BookOp[] }
  | { kind: 'document'; tab: string; ops: DocOp[] }
  | { kind: 'sheets'; ops: SheetOp[] }
  | { kind: 'canvas'; tab: string; ops: CanvasOp[]; ifRevision?: Record<string, number> }
  | { kind: 'slides'; tab: string; ops: SlidesOp[]; ifRevision?: Record<string, number> };

/** The change envelope every workbook edit travels in (CHANGE-ENV-001). */
export interface BookChange<P extends AnyPart = BookPart> {
  id: string;
  author: BookAuthor;
  time: BookTime;
  parts: P[];
}

/** A built-in kind of book tab, or a host's own. */
export type TabKind = 'document' | 'sheet' | 'canvas' | 'html' | 'slides' | (string & {});

/** One part of an engine that backs every tab of its kinds, as its tab shows it: a grid sheet
 * of the sheets (CHANGE-BOOK-004). */
export type SharedPart = { id: string; name: string; color?: string | null; hidden: boolean };

let bookLoading: Promise<void> | undefined;
let bookLoaded = false;

/** Lazily fetches and instantiates `usual_wasm_book_bg.wasm` once (tiny book structure + assets). */
export function loadBook(): Promise<void> {
  if (bookLoaded) return Promise.resolve();
  bookLoading ??= initBook().then(() => {
    bookLoaded = true;
    registerAssetHasher(wasmBookHashAsset);
  });
  return bookLoading;
}

/** Synchronously instantiates `usual_wasm_book_bg.wasm` (used in Node/Vitest and custom hosts). */
export function loadBookSync(wasm: BufferSource | WebAssembly.Module): void {
  initBookSync({ module: wasm });
  bookLoaded = true;
  bookLoading = Promise.resolve();
  registerAssetHasher(wasmBookHashAsset);
}

/** Returns whether the book structure WASM module has been loaded. */
export function isBookLoaded(): boolean {
  return bookLoaded;
}

export type {
  BookBook as BookValue,
  BookChange as Change,
  BookGroup as Group,
  BookOp,
  BookPart as Part,
  BookTab as Tab,
  BookTime as Time,
};

/** A workbook's structure (CHANGE-BOOK-001), checked by the engine. */
export class Book implements Disposable {
  #inner: WasmBook;
  #value: BookBook | undefined;

  private constructor(inner: WasmBook) {
    this.#inner = inner;
  }

  /** The structure a JSON holds. Throws `CoreError` when it breaks a rule (CHANGE-BOOK-003). */
  static fromJson(json: string): Book {
    return new Book(call(() => WasmBook.fromJson(json)));
  }

  static from(value: BookBook): Book {
    return Book.fromJson(toJson(value));
  }

  toJson(): string {
    return this.#inner.toJson();
  }

  /** The structure now. Read-only: change it with `apply`. */
  get value(): BookBook {
    return (this.#value ??= parseJson<BookBook>(this.#inner.toJson()));
  }

  /** Applies a batch; returns its reverse. Refused, nothing changes. */
  apply(input: BookOp | BookOp[]): BookOp[] {
    const ops = Array.isArray(input) ? input : [input];
    const reverse = parseJson<BookOp[]>(call(() => this.#inner.apply(toJson(ops))));
    this.#value = undefined;
    return reverse;
  }

  /** Throws unless the tabs of `tabKinds`, which one shared engine backs, match its parts
   * (CHANGE-BOOK-004): for the sheets, `['sheet']` and the grid sheets. */
  checkParts(tabKinds: readonly string[], parts: readonly SharedPart[]): void {
    const clean = parts.map(({ id, name, color, hidden }) => ({
      id,
      name,
      hidden,
      ...(color && { color }),
    }));
    call(() => this.#inner.checkParts([...tabKinds], toJson(clean)));
  }

  free(): void {
    this.#inner.free();
  }

  [Symbol.dispose](): void {
    this.free();
  }
}

/** A document tab's engine, as a change needs it. */
export type DocumentEngine = {
  apply(ops: DocOp[]): DocOp[];
  /** The document's file with the bytes of its assets: what a move function reads as the state
   * both started from (CHANGE-LOG-003). */
  toJsonWithAssets?(): string;
  /** Compact packed binary checkpoint snapshot of this document (zero base64 JSON bloat). */
  checkpointPacked?(): Uint8Array<ArrayBuffer>;
};
/** The grids' engine, as a change needs it. */
export type SheetsEngine = {
  /** `change`: the change's ID, which random numbers start from (CHANGE-SAME-002).
   * `accepted`: the change was accepted elsewhere, checked under its author's access, and is
   * applied without checking it again (CHANGE-SAME-003). */
  apply(
    ops: SheetOp[],
    clock: BookTime,
    change?: string,
    accepted?: boolean,
  ): { reverse: SheetOp[] };
  /** Replays a batch of already-accepted sheets changes in a single WASM call without reverse ops. */
  applyAccepted?(changes: readonly { id: string; time: BookTime; ops: SheetOp[] }[]): void;
  /** The ID of the latest change applied, which a refused change puts back. */
  lastChange(): string | undefined;
  setLastChange(id: string | undefined): void;
  sheets(): { id: string; name: string; color?: string | null; hidden: boolean }[];
  /** The grids' file with the bytes of its assets: what a move function reads as the state both
   * started from (CHANGE-LOG-003). */
  toJsonWithAssets?(): string;
  /** Compact packed binary checkpoint snapshot of the sheets workbook. */
  checkpointPacked?(): Uint8Array<ArrayBuffer>;
};
/** A canvas or HTML tab's engine, as a change needs it. */
export type CanvasEngine = {
  apply(
    ops: CanvasOp[],
    context: {
      author: BookChange['author'];
      at: number;
      ifRevision?: Record<string, number>;
      /** The change's ID: the element ids the batch creates are worked out from it. */
      change?: string;
    },
  ): { reverse: CanvasOp[] };
  /** The canvas's file with the bytes of its assets, as for a document. */
  toJsonWithAssets?(): string;
  /** Compact packed binary checkpoint snapshot of this canvas. */
  checkpointPacked?(): Uint8Array<ArrayBuffer>;
};

/** A slides tab's engine, as a change needs it. */
export type SlidesEngine = {
  apply(
    ops: SlidesOp[],
    context: {
      author: { id: string; kind: string; name?: string };
      at: number;
      ifRevision?: Record<string, number>;
    },
  ): { reverse: SlidesOp[] };
  /** The deck's native file with the bytes of its assets, as for a document. */
  toJsonWithAssets?(): string;
  /** Compact packed binary checkpoint snapshot of this deck. */
  checkpointPacked?(): Uint8Array<ArrayBuffer>;
};

/** What a change gives an engine with its operations. */
export type PartContext = {
  author: BookAuthor;
  time: BookTime;
  /** The change's ID; for an undo, the engine's latest change before the refused one. */
  changeId: string | undefined;
  /** Accepted elsewhere (or the reverse of one applied here): applied without checking access
   * or revisions again (CHANGE-SAME-003, CHANGE-LOG-003). */
  accepted: boolean;
  ifRevision?: Record<string, number>;
};

/** Any engine, as a change needs it: the engine handles and a host's own engines give this. */
export interface PartEngine {
  /** Applies a part's operations as one batch; returns their reverse. Refused, nothing changed. */
  applyPart(ops: readonly unknown[], context: PartContext): { reverse: unknown[] };
  /** The ID of the latest change applied, for an engine whose content depends on it (the sheets'
   * random numbers, CHANGE-SAME-002); a refused change puts it back. */
  lastChange?(): string | undefined;
  setLastChange?(id: string | undefined): void;
  /** For an engine that backs every tab of its kinds: those kinds and its parts in order, which
   * the book's tabs must match after a change (CHANGE-BOOK-004). */
  shared?: { tabKinds: readonly string[]; parts(): SharedPart[] };
}

/** What holds a workbook's engines: its structure, and the engine a part names when asked.
 * `engine` answers for any kind; the built-in shortcuts are a holder's other way to give the
 * four built-in engines, and either may be left out. */
export type ChangeHolder = {
  book: Book;
  /** The engine of a kind: at `tab`, or the shared one when `tab` is none. */
  engine?(kind: string, tab: string | undefined): PartEngine | undefined;
  document?(tab: string): DocumentEngine | undefined;
  sheets?(): SheetsEngine | undefined;
  canvas?(tab: string): CanvasEngine | undefined;
  slides?(tab: string): SlidesEngine | undefined;
  /** Whether it has the engine at a target (`partOf`) open; by default, whether the built-in
   * shortcuts give one. */
  has?(target: string): boolean;
  /** The kinds of the shared engines it holds besides the sheets, checked against the book's
   * tabs after a change to the book (CHANGE-BOOK-004). */
  sharedKinds?: readonly string[];
};

export type ApplyOptions = {
  /** Applies only the parts for these engines (`partOf`), for a copy that has only some open:
   * an accepted change, whose parts were checked together where it was made. */
  only?: (engine: string) => boolean;
  /** The change was accepted elsewhere (or is the reverse of one applied here): the engines
   * apply it without checking access or revisions again (CHANGE-SAME-003). */
  accepted?: boolean;
};

/** A built-in engine's adapter as a `PartEngine`. */
function builtIn(
  holder: ChangeHolder,
  kind: string,
  tab: string | undefined,
): PartEngine | undefined {
  switch (kind) {
    case 'document': {
      const doc = tab === undefined ? undefined : holder.document?.(tab);
      return doc && { applyPart: (ops) => ({ reverse: doc.apply(ops as DocOp[]) }) };
    }
    case 'sheets': {
      const sheets = tab === undefined ? holder.sheets?.() : undefined;
      return (
        sheets && {
          applyPart: (ops, c) => sheets.apply(ops as SheetOp[], c.time, c.changeId, c.accepted),
          lastChange: () => sheets.lastChange(),
          setLastChange: (id) => sheets.setLastChange(id),
          shared: { tabKinds: ['sheet'], parts: () => sheets.sheets() },
        }
      );
    }
    case 'canvas': {
      const canvas = tab === undefined ? undefined : holder.canvas?.(tab);
      return (
        canvas && {
          // The element ids the part creates are worked out from the change (CHANGE-ID-001).
          applyPart: (ops, c) =>
            canvas.apply(ops as CanvasOp[], {
              author: c.author,
              at: c.time.unixMs,
              ...(c.ifRevision && { ifRevision: c.ifRevision }),
              ...(c.changeId !== undefined && { change: c.changeId }),
            }),
        }
      );
    }
    case 'slides': {
      const slides = tab === undefined ? undefined : holder.slides?.(tab);
      return (
        slides && {
          applyPart: (ops, c) =>
            slides.apply(ops as SlidesOp[], {
              author: c.author,
              at: c.time.unixMs,
              ...(c.ifRevision && { ifRevision: c.ifRevision }),
            }),
        }
      );
    }
    default:
      return undefined;
  }
}

/** Whether a holder has the engine at a target open: `book`, a shared engine's kind as
 * `sheets`, or a tab's ID. */
export function holds(holder: ChangeHolder, target: string): boolean {
  if (target === 'book') return true;
  if (holder.has) return holder.has(target);
  if (target === 'sheets') return holder.sheets?.() !== undefined;
  return (
    holder.document?.(target) !== undefined ||
    holder.canvas?.(target) !== undefined ||
    holder.slides?.(target) !== undefined
  );
}

function engineFor(holder: ChangeHolder, part: AnyPart): PartEngine | undefined {
  return holder.engine?.(part.kind, part.tab) ?? builtIn(holder, part.kind, part.tab);
}

/** Pure-JS CHANGE-ENV-001 envelope validation (avoids serializing the entire change to WASM). */
function validateChangeEnvelope(change: BookChange<AnyPart>): void {
  if (!change || typeof change !== 'object') {
    throw new CoreError('invalid_value', 'A change must be an object.');
  }
  if (typeof change.id !== 'string' || change.id.length === 0 || change.id.length > 64) {
    throw new CoreError('invalid_value', "A change's ID is 1 to 64 characters.");
  }
  const author = change.author;
  if (!author || typeof author !== 'object') {
    throw new CoreError('invalid_value', 'A change requires an author.');
  }
  if (typeof author.id !== 'string' || author.id.length === 0 || author.id.length > 128) {
    throw new CoreError('invalid_value', "an author's id is 1 to 128 characters");
  }
  if (author.kind !== 'person' && author.kind !== 'agent') {
    throw new CoreError('invalid_value', "an author's kind is person or agent");
  }
  if (typeof author.name !== 'string' || author.name.length === 0 || author.name.length > 100) {
    throw new CoreError('invalid_value', "an author's name is 1 to 100 characters");
  }
  const time = change.time;
  if (!time || typeof time !== 'object') {
    throw new CoreError('invalid_value', 'A change requires a time.');
  }
  if (typeof time.unixMs !== 'number' || !Number.isInteger(time.unixMs) || time.unixMs < 0) {
    throw new CoreError(
      'invalid_value',
      "A change's time is a whole number of milliseconds since 1970.",
    );
  }
  if (
    typeof time.utcOffsetMinutes !== 'number' ||
    !Number.isInteger(time.utcOffsetMinutes) ||
    Math.abs(time.utcOffsetMinutes) > 840
  ) {
    throw new CoreError(
      'invalid_value',
      "A change's UTC offset is a whole number of minutes from -840 to 840.",
    );
  }
  if (!Array.isArray(change.parts) || change.parts.length === 0) {
    throw new CoreError('invalid_value', 'A change has at least one part.');
  }
  for (const part of change.parts) {
    if (!part || typeof part !== 'object' || !Array.isArray(part.ops)) {
      throw new CoreError('invalid_value', 'Each change part must have an ops array.');
    }
    if (typeof part.kind !== 'string' || part.kind.length === 0 || part.kind.length > 64) {
      throw new CoreError('invalid_value', "A part's kind is 1 to 64 characters.");
    }
    if (part.tab !== undefined && (typeof part.tab !== 'string' || part.kind === 'book')) {
      throw new CoreError('invalid_value', 'The book part names no tab; a tab is a string.');
    }
  }
}

/** Throws `CoreError` unless the change's envelope is one (CHANGE-ENV-001). */
export function checkChange(change: BookChange<AnyPart>): void {
  call(() => wasmCheckChange(toJson(change)));
}

function missing(part: number, what: string): CoreError {
  return new CoreError('not_found', `Part ${part + 1} of the change names ${what}, not open here.`);
}

/** The engine a part is for: its tab, or its kind when it names none (`book`, `sheets`). */
export function partOf(part: AnyPart): string {
  return part.tab ?? part.kind;
}

function applyPart<P extends AnyPart>(
  change: BookChange<P>,
  holder: ChangeHolder,
  part: P,
  at: number,
  id: string | undefined = change.id,
  accepted = false,
): P {
  if (part.kind === 'book') {
    return { kind: 'book', ops: holder.book.apply(part.ops as BookOp[]) } as unknown as P;
  }
  const engine = engineFor(holder, part);
  if (!engine) {
    throw missing(at, part.tab === undefined ? `the ${part.kind}` : `the ${part.kind} ${part.tab}`);
  }
  // An accepted change's revisions were checked where it was made (CHANGE-LOG-003).
  const context: PartContext = {
    author: change.author,
    time: change.time,
    changeId: id,
    accepted,
    ...(part.ifRevision && !accepted && { ifRevision: part.ifRevision }),
  };
  const { reverse } = engine.applyPart(part.ops, context);
  return {
    kind: part.kind,
    ...(part.tab !== undefined && { tab: part.tab }),
    ops: reverse,
  } as unknown as P;
}

/**
 * Applies a change's parts in order, all or none (CHANGE-ENV-002), and returns its reverse
 * (CHANGE-ENV-003). A refused part reverses the parts before it, and the refusal says which part
 * it was. A change that touches the book or a shared engine is refused when, after it, the
 * book's tabs and that engine's parts differ (CHANGE-BOOK-004).
 */
export function applyChange<P extends AnyPart = BookPart>(
  change: BookChange<P>,
  holder: ChangeHolder,
  options: ApplyOptions = {},
): BookChange<P> {
  const only = options.only;
  const parts = only ? change.parts.filter((part) => only(partOf(part))) : change.parts;
  const empty = (): BookChange<P> => ({
    id: `${change.id}:undo`,
    author: change.author,
    time: change.time,
    parts: [],
  });
  if (options.accepted && parts.length === 0) return empty();
  if (!options.accepted) validateChangeEnvelope(change);
  if (parts.length === 0) return empty();

  const reverses: P[] = [];
  // Each engine's latest change, put back by a refused change (the grids' random numbers).
  const before = new Map<PartEngine, string | undefined>();
  for (const part of parts) {
    if (part.kind === 'book') continue;
    const engine = engineFor(holder, part);
    if (engine?.lastChange && !before.has(engine)) before.set(engine, engine.lastChange());
  }
  const lastOf = (part: P) => {
    const engine = part.kind === 'book' ? undefined : engineFor(holder, part);
    return engine && before.has(engine) ? before.get(engine) : change.id;
  };
  const undo = () => {
    for (const reverse of reverses.toReversed()) {
      applyPart(change, holder, reverse, -1, lastOf(reverse), true);
    }
    for (const [engine, last] of before) engine.setLastChange?.(last);
  };
  for (const [at, part] of parts.entries()) {
    try {
      reverses.push(applyPart(change, holder, part, at, change.id, options.accepted));
    } catch (error) {
      undo();
      if (error instanceof CoreError && !error.message.startsWith('Part ')) {
        throw new CoreError(
          error.code,
          `Part ${at + 1} of the change: ${error.message}`,
          error.details,
        );
      }
      throw error;
    }
  }
  if (!options.only) {
    // The shared engines to check: every one the holder has when the book changed.
    const bookChanged = parts.some((p) => p.kind === 'book');
    const shared = new Set<PartEngine>();
    for (const part of parts) {
      if (part.kind === 'book' || part.tab !== undefined) continue;
      const engine = engineFor(holder, part);
      if (engine?.shared) shared.add(engine);
    }
    if (bookChanged) {
      for (const kind of ['sheets', ...(holder.sharedKinds ?? [])]) {
        const engine = engineFor(holder, { kind, ops: [] });
        if (engine?.shared) shared.add(engine);
      }
    }
    try {
      for (const engine of shared) {
        if (engine.shared) holder.book.checkParts(engine.shared.tabKinds, engine.shared.parts());
      }
    } catch (error) {
      undo();
      throw error;
    }
  }
  return { ...empty(), parts: reverses.toReversed() };
}

export {
  ChangeBuilder,
  timeIn,
  Workbook,
  type ChangeMeta,
  type LinkAddress,
  type WorkbookEngine,
} from './workbook.ts';
