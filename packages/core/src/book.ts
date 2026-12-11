// A workbook's structure and the change every tab's edits travel in (spec/changes, decision
// 0037). `Book` keeps the tabs, their names, groups, colours and hidden state, the workbook's
// name and timezone; `applyChange` applies a change's parts to their engines in order, all or
// none, and returns its reverse.

import initBook, {
  initSync as initBookSync,
  BookModel as WasmBook,
  checkChange as wasmCheckChange,
  hashAsset as wasmBookHashAsset,
  type Book as BookBook,
  type BookAuthor,
  type BookGridSheet,
  type BookGroup,
  type BookOp,
  type BookTab,
  type BookTabKind,
  type BookTime,
} from '../wasm-book/usual_wasm_book.js';
import type { CanvasOp } from '../wasm-canvas/usual_wasm_canvas.js';
import type { Op as DocOp } from '../wasm-docs/usual_wasm_docs.js';
import type { SheetOp } from '../wasm-sheets/usual_wasm_sheets.js';
import type { SlidesOp } from '../wasm-slides/usual_wasm_slides.js';
import { registerAssetHasher } from './assets.ts';
import { call, CoreError } from './errors.ts';
import { parseJson, toJson } from './json.ts';

/** One engine's operations in a change (CHANGE-ENV-001). */
export type BookPart =
  | { kind: 'book'; ops: BookOp[] }
  | { kind: 'document'; tab: string; ops: DocOp[] }
  | { kind: 'sheets'; ops: SheetOp[] }
  | { kind: 'canvas'; tab: string; ops: CanvasOp[]; ifRevision?: Record<string, number> }
  | { kind: 'slides'; tab: string; ops: SlidesOp[]; ifRevision?: Record<string, number> };

/** The change envelope every workbook edit travels in (CHANGE-ENV-001). */
export interface BookChange {
  id: string;
  author: BookAuthor;
  time: BookTime;
  parts: BookPart[];
}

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
  BookGridSheet as GridSheet,
  BookGroup as Group,
  BookOp,
  BookPart as Part,
  BookTab as Tab,
  BookTabKind as TabKind,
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

  /** Throws unless the sheet tabs match the grids' sheets (CHANGE-BOOK-004). */
  checkGrids(sheets: readonly BookGridSheet[]): void {
    call(() => this.#inner.checkGrids(toJson(sheets)));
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

/** What holds a workbook's engines: its structure, and each tab's engine when asked. */
export type ChangeHolder = {
  book: Book;
  document(tab: string): DocumentEngine | undefined;
  sheets(): SheetsEngine | undefined;
  canvas(tab: string): CanvasEngine | undefined;
  /** A holder without slides tabs may leave it out. */
  slides?(tab: string): SlidesEngine | undefined;
};

export type ApplyOptions = {
  /** Applies only the parts for these engines (`partOf`), for a copy that has only some open:
   * an accepted change, whose parts were checked together where it was made. */
  only?: (engine: string) => boolean;
  /** The change was accepted elsewhere (or is the reverse of one applied here): the grids
   * apply it without checking access again (CHANGE-SAME-003). */
  accepted?: boolean;
};

/** Pure-JS CHANGE-ENV-001 envelope validation (avoids serializing the entire change to WASM). */
function validateChangeEnvelope(change: BookChange): void {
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
    switch (part.kind) {
      case 'book':
      case 'sheets':
        break;
      case 'document':
      case 'canvas':
      case 'slides':
        if (typeof part.tab !== 'string') {
          throw new CoreError('invalid_value', `A ${part.kind} part requires a tab ID.`);
        }
        break;
      default:
        throw new CoreError('invalid_value', `Unknown change part kind.`);
    }
  }
}

/** Throws `CoreError` unless the change's envelope is one (CHANGE-ENV-001). */
export function checkChange(change: BookChange): void {
  call(() => wasmCheckChange(toJson(change)));
}

function missing(part: number, what: string): CoreError {
  return new CoreError('not_found', `Part ${part + 1} of the change names ${what}, not open here.`);
}

/** The engine a part is for: `book`, `sheets` or a tab's ID. */
export function partOf(part: BookPart): string {
  return part.kind === 'book' || part.kind === 'sheets' ? part.kind : part.tab;
}

function applyPart(
  change: BookChange,
  holder: ChangeHolder,
  part: BookPart,
  at: number,
  id: string | undefined = change.id,
  accepted = false,
): BookPart {
  switch (part.kind) {
    case 'book':
      return { kind: 'book', ops: holder.book.apply(part.ops) };
    case 'document': {
      const doc = holder.document(part.tab);
      if (!doc) throw missing(at, `the document ${part.tab}`);
      return { kind: 'document', tab: part.tab, ops: doc.apply(part.ops) };
    }
    case 'sheets': {
      const sheets = holder.sheets();
      if (!sheets) throw missing(at, 'the sheets');
      return { kind: 'sheets', ops: sheets.apply(part.ops, change.time, id, accepted).reverse };
    }
    case 'canvas': {
      const canvas = holder.canvas(part.tab);
      if (!canvas) throw missing(at, `the canvas ${part.tab}`);
      // The element ids the part creates are worked out from the change (CHANGE-ID-001). An
      // accepted change's revisions were checked where it was made (CHANGE-LOG-003).
      const context = {
        author: change.author,
        at: change.time.unixMs,
        ...(part.ifRevision && !accepted && { ifRevision: part.ifRevision }),
        change: change.id,
      };
      return { kind: 'canvas', tab: part.tab, ops: canvas.apply(part.ops, context).reverse };
    }
    case 'slides': {
      const slides = holder.slides?.(part.tab);
      if (!slides) throw missing(at, `the slides ${part.tab}`);
      // Revisions read were checked where an accepted change was made (CHANGE-LOG-003).
      const context = {
        author: change.author,
        at: change.time.unixMs,
        ...(part.ifRevision && !accepted && { ifRevision: part.ifRevision }),
      };
      return { kind: 'slides', tab: part.tab, ops: slides.apply(part.ops, context).reverse };
    }
  }
}

/**
 * Applies a change's parts in order, all or none (CHANGE-ENV-002), and returns its reverse
 * (CHANGE-ENV-003). A refused part reverses the parts before it, and the refusal says which part
 * it was. A change with a `book` or `sheets` part is refused when, after it, the sheet tabs and
 * the grids' sheets differ (CHANGE-BOOK-004).
 */
export function applyChange(
  change: BookChange,
  holder: ChangeHolder,
  options: ApplyOptions = {},
): BookChange {
  const only = options.only;
  const parts = only ? change.parts.filter((part) => only(partOf(part))) : change.parts;
  if (options.accepted && parts.length === 0) {
    return {
      id: `${change.id}:undo`,
      author: change.author,
      time: change.time,
      parts: [],
    };
  }
  if (!options.accepted) {
    validateChangeEnvelope(change);
  }
  if (parts.length === 0) {
    return {
      id: `${change.id}:undo`,
      author: change.author,
      time: change.time,
      parts: [],
    };
  }
  const reverses: BookPart[] = [];
  // Put back by a refused change, so the grids' random numbers are as they were.
  const grids = parts.some((p) => p.kind === 'sheets') ? holder.sheets() : undefined;
  const last = grids?.lastChange();
  const undo = () => {
    for (const reverse of reverses.toReversed()) applyPart(change, holder, reverse, -1, last, true);
    grids?.setLastChange(last);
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
  const sheets =
    !options.only && parts.some((p) => p.kind === 'book' || p.kind === 'sheets')
      ? holder.sheets()
      : undefined;
  if (sheets) {
    try {
      holder.book.checkGrids(
        sheets
          .sheets()
          .map(({ id, name, color, hidden }) => ({ id, name, hidden, ...(color && { color }) })),
      );
    } catch (error) {
      undo();
      throw error;
    }
  }
  return {
    id: `${change.id}:undo`,
    author: change.author,
    time: change.time,
    parts: reverses.toReversed(),
  };
}
