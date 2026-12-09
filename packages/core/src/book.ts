// A workbook's structure and the change every tab's edits travel in (spec/changes, decision
// 0037). `Book` keeps the tabs, their names, groups, colours and hidden state, the workbook's
// name and timezone; `applyChange` applies a change's parts to their engines in order, all or
// none, and returns its reverse.

import {
  BookModel as WasmBook,
  checkChange as wasmCheckChange,
  type Book as BookBook,
  type BookChange,
  type BookGridSheet,
  type BookGroup,
  type BookOp,
  type BookPart,
  type BookTab,
  type BookTabKind,
  type BookTime,
  type CanvasOp,
  type Op as DocOp,
  type SheetOp,
  type SlidesOp,
} from '../wasm/usual_wasm.js';
import { call, CoreError } from './errors.ts';
import { parseJson, toJson } from './json.ts';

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
  /** The ID of the latest change applied, which a refused change puts back. */
  lastChange(): string | undefined;
  setLastChange(id: string | undefined): void;
  sheets(): { id: string; name: string; color?: string | null; hidden: boolean }[];
  /** The grids' file with the bytes of its assets: what a move function reads as the state both
   * started from (CHANGE-LOG-003). */
  toJsonWithAssets?(): string;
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
  ): { reverse: SlidesOp };
  /** The deck's native file with the bytes of its assets, as for a document. */
  toJsonWithAssets?(): string;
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
      return { kind: 'slides', tab: part.tab, ops: [slides.apply(part.ops, context).reverse] };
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
  checkChange(change);
  if (options.only) {
    const only = options.only;
    change = { ...change, parts: change.parts.filter((part) => only(partOf(part))) };
  }
  const reverses: BookPart[] = [];
  // Put back by a refused change, so the grids' random numbers are as they were.
  const grids = change.parts.some((p) => p.kind === 'sheets') ? holder.sheets() : undefined;
  const last = grids?.lastChange();
  const undo = () => {
    for (const reverse of reverses.toReversed()) applyPart(change, holder, reverse, -1, last, true);
    grids?.setLastChange(last);
  };
  for (const [at, part] of change.parts.entries()) {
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
    !options.only && change.parts.some((p) => p.kind === 'book' || p.kind === 'sheets')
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
