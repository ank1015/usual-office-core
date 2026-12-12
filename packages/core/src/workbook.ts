// The workbook as a container (decisions 0040 and 0041): its structure (`Book`) and the engines
// its tabs need, of any kind, with a builder for the changes that edit them. Nothing here knows
// a kind of engine by name: a document, the sheets or a host's own engine is a `WorkbookEngine`
// mounted at its tab (or, for one that backs every tab of its kinds, at its kind).

import type { BookOp, BookAuthor, BookTime } from '../wasm-book/usual_wasm_book.js';
import type { CanvasOp } from '../wasm-canvas/usual_wasm_canvas.js';
import type { Op as DocOp } from '../wasm-docs/usual_wasm_docs.js';
import type { SheetOp } from '../wasm-sheets/usual_wasm_sheets.js';
import type { SlidesOp } from '../wasm-slides/usual_wasm_slides.js';
import {
  applyChange,
  Book,
  type AnyPart,
  type ApplyOptions,
  type BookChange,
  type BookPart,
  type ChangeHolder,
  type PartEngine,
} from './book.ts';
import { CoreError } from './errors.ts';

/** An address in a tab that another tab links to. */
export type LinkAddress = { anchor: string } | { range: string };

/** An engine a workbook holds: what a change needs of it, its kind, and optionally its file, its
 * linkable values and how to free it. Every engine handle is one; so is a host's own engine. */
export type WorkbookEngine = PartEngine & {
  /** The kind of its change parts: `document`, `sheets`, `canvas`, `slides`, or a host's own. */
  readonly kind: string;
  /** Its native file. */
  toJson?(): string;
  /** The value at an address in it; `part` is the part a tab shows, for a shared engine. */
  linkValue?(part: string | undefined, at: LinkAddress): unknown;
  free?(): void;
};

/** The workbook timezone's offset from UTC at an instant (CHANGE-SAME-001). */
export function timeIn(timezone: string, unixMs: number = Date.now()): BookTime {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: timezone,
    hourCycle: 'h23',
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
    second: 'numeric',
  }).formatToParts(unixMs);
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0);
  const local = Date.UTC(
    get('year'),
    get('month') - 1,
    get('day'),
    get('hour'),
    get('minute'),
    get('second'),
  );
  const seconds = Math.floor(unixMs / 1000) * 1000;
  return { unixMs, utcOffsetMinutes: Math.round((local - seconds) / 60_000) };
}

/** Who makes a change, when, and its ID. */
export type ChangeMeta = {
  author: BookAuthor;
  /** By default, now in the workbook's timezone, or at UTC without a workbook. */
  time?: BookTime;
  /** By default, a random UUID. */
  id?: string;
};

/** Builds a change part by part (CHANGE-ENV-001): the built-in kinds typed, any other by
 * `part`. Parts are applied in the order added. */
export class ChangeBuilder<P extends AnyPart = BookPart> {
  readonly #meta: Required<ChangeMeta>;
  readonly #parts: AnyPart[] = [];

  constructor(meta: ChangeMeta) {
    this.#meta = {
      author: meta.author,
      time: meta.time ?? timeIn('UTC'),
      id: meta.id ?? crypto.randomUUID(),
    };
  }

  /** The workbook's structure (CHANGE-BOOK-002). */
  book(ops: BookOp | BookOp[]): this {
    return this.#add({ kind: 'book', ops: [ops].flat() });
  }

  document(tab: string, ops: DocOp | DocOp[]): this {
    return this.#add({ kind: 'document', tab, ops: [ops].flat() });
  }

  sheets(ops: SheetOp | SheetOp[]): this {
    return this.#add({ kind: 'sheets', ops: [ops].flat() });
  }

  canvas(tab: string, ops: CanvasOp | CanvasOp[], ifRevision?: Record<string, number>): this {
    return this.#add({ kind: 'canvas', tab, ops: [ops].flat(), ...(ifRevision && { ifRevision }) });
  }

  slides(tab: string, ops: SlidesOp | SlidesOp[], ifRevision?: Record<string, number>): this {
    return this.#add({ kind: 'slides', tab, ops: [ops].flat(), ...(ifRevision && { ifRevision }) });
  }

  /** A part of any kind: `tab` for an engine that backs one tab, none for a shared one. */
  part(
    kind: string,
    tab: string | undefined,
    ops: readonly unknown[],
    ifRevision?: Record<string, number>,
  ): ChangeBuilder<P | AnyPart> {
    return this.#add({
      kind,
      ...(tab !== undefined && { tab }),
      ops,
      ...(ifRevision && { ifRevision }),
    });
  }

  /** The change. Throws `CoreError` when it has no part. */
  build(): BookChange<P> {
    if (this.#parts.length === 0) {
      throw new CoreError('invalid_value', 'A change has at least one part.');
    }
    return { ...this.#meta, parts: [...this.#parts] as P[] };
  }

  #add(part: AnyPart): this {
    this.#parts.push(part);
    return this;
  }
}

/** A workbook: its structure and the engines mounted for its tabs, applying changes across
 * them all or none. It frees every engine it holds when disposed. */
export class Workbook implements Disposable {
  readonly book: Book;
  /** Engines by target: a tab's ID, or a shared engine's kind. */
  readonly #engines = new Map<string, WorkbookEngine>();

  constructor(book: Book) {
    this.book = book;
  }

  /** A workbook from its structure's JSON. */
  static fromJson(bookJson: string): Workbook {
    return new Workbook(Book.fromJson(bookJson));
  }

  /** Mounts an engine at a tab, or at its kind when `tab` is none (an engine that backs every
   * tab of its kinds, as the sheets). One mounted there before is freed. */
  mount(tab: string | undefined, engine: WorkbookEngine): void {
    const target = tab ?? engine.kind;
    const was = this.#engines.get(target);
    if (was && was !== engine) was.free?.();
    this.#engines.set(target, engine);
  }

  /** Takes the engine at a target out, without freeing it. */
  unmount(target: string): WorkbookEngine | undefined {
    const engine = this.#engines.get(target);
    this.#engines.delete(target);
    return engine;
  }

  /** The engine at a target: a tab's ID, or a shared engine's kind. */
  engine<E extends WorkbookEngine = WorkbookEngine>(target: string): E | undefined {
    return this.#engines.get(target) as E | undefined;
  }

  /** Every mounted target. */
  targets(): string[] {
    return [...this.#engines.keys()];
  }

  /** What `applyChange` needs of this workbook. */
  get holder(): ChangeHolder {
    return {
      book: this.book,
      engine: (kind, tab) => {
        const engine = this.#engines.get(tab ?? kind);
        return engine?.kind === kind ? engine : undefined;
      },
      has: (target) => target === 'book' || this.#engines.has(target),
      sharedKinds: [...this.#engines.values()].flatMap((e) => (e.shared ? [e.kind] : [])),
    };
  }

  /** A builder for a change to this workbook, timed in its timezone unless `time` is given. */
  change(meta: ChangeMeta): ChangeBuilder {
    return new ChangeBuilder({ time: timeIn(this.book.value.timezone), ...meta });
  }

  /** Applies a change (or a builder's) all or none, and returns its reverse (CHANGE-ENV-002/3). */
  apply<P extends AnyPart = BookPart>(
    change: BookChange<P> | ChangeBuilder<P>,
    options?: ApplyOptions,
  ): BookChange<P> {
    const built = change instanceof ChangeBuilder ? change.build() : change;
    return applyChange(built, this.holder, options);
  }

  /** The value at an address in a tab, from the engine that backs it: the tab's own, or the
   * shared engine of its kind with the part the tab shows. */
  linkValue(tab: string, at: LinkAddress): unknown {
    const found = this.book.value.tabs.find((t) => t.id === tab);
    if (!found) throw new CoreError('not_found', `There is no tab ${tab}.`);
    const own = this.#engines.get(tab);
    const shared = [...this.#engines.values()].find((e) => e.shared?.tabKinds.includes(found.kind));
    const engine = own ?? shared;
    if (!engine) throw new CoreError('not_found', `The tab ${tab} is not open here.`);
    if (!engine.linkValue) throw new CoreError('invalid_value', `A ${engine.kind} has no values.`);
    return engine.linkValue(own ? undefined : found.part, at);
  }

  [Symbol.dispose](): void {
    for (const engine of this.#engines.values()) engine.free?.();
    this.#engines.clear();
    this.book.free();
  }
}
