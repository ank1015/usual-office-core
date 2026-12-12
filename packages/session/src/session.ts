// An open workbook over any backend (docs/vision.md, layer 3; decisions 0042 and 0046): its book
// and engines in a `Workbook`, a `WorkbookCopy` that commits this copy's changes in order and
// applies others', asset bytes carried with the changes that name them, and an undo history of
// this copy's own changes. An editor opens the engines of the tabs it shows (`lazy`), edits
// through `edit` or `record`, and folds what it shows (`fold`). It runs wherever the engines do:
// a browser, a worker, Node.

import {
  AssetStore,
  CoreError,
  load,
  namedAssets,
  unpackCheckpoint,
  type CheckpointDelta,
} from '@usual-office/core';
import { Document } from '@usual-office/core/docs';
import { type LinkReference } from '@usual-office/core/links';
import type {
  Accepted,
  Backend,
  CanvasAsset,
  CheckpointContent,
  CommitNote,
  Content,
  Version,
  WorkbookLog,
} from '@usual-office/core/backend';
import {
  applyChange,
  Book,
  ChangeBuilder,
  partOf,
  timeIn,
  Workbook,
  type Author,
  type BookChange,
  type CanvasEngine,
  type Change,
  type ChangeHolder,
  type DocumentEngine,
  type ChangeMeta,
  type SheetsEngine,
  type SlidesEngine,
  type Tab,
  type WorkbookEngine,
  addedAssets,
  bookOpsForGrids,
  gridSheets,
} from '@usual-office/core/book';
import { Canvas } from '@usual-office/core/canvas';
import { Access, Sheets } from '@usual-office/core/sheets';
import { Deck } from '@usual-office/core/slides';

import { contentAssets } from './assetsOf.ts';
import { WorkbookCopy, type MoveOwn } from './copy.ts';
import type { KeptChanges } from './kept.ts';

/** One engine's content as a log gives it. */
export type EngineContent = {
  /** '' when the log gives a binary checkpoint without its JSON (`WorkbookLog.content`). */
  json: string;
  checkpoint?: Uint8Array | CheckpointDelta;
  assets?: CanvasAsset[];
};

/** Opens the engine for a target (a tab's ID, or `sheets`) from its content, with the
 * workbook's asset store; `kind` is the tab's kind (`sheet` for `sheets`). */
export type OpenEngine = (
  kind: string,
  content: EngineContent,
  assets: AssetStore,
) => WorkbookEngine | undefined;

/** What a person is doing in a workbook, as others see it: the author it is, and what the host
 * puts beside it (the tab shown, the selection). */
export type Presence = { author: Author } & Record<string, unknown>;

/** The way presence travels between copies: the host's (a room, a channel between pages). */
export interface PresenceChannel {
  publish(state: Presence): void;
  /** Called with everyone else's presence each time it changes. Answers how to stop. */
  subscribe(listener: (peers: Presence[]) => void): () => void;
}

/** Values of links to other workbooks, which this session does not hold (LINK-REF-001). */
export interface LinkResolver {
  get(ref: LinkReference): Promise<unknown>;
  /** Called with the value each time it changes. Answers how to stop. */
  watch?(ref: LinkReference, listener: (value: unknown) => void): () => void;
}

export type OpenWorkbookOptions = {
  backend: Backend;
  /** The workbook's ID. */
  id: string;
  /** Who makes this copy's changes. */
  author: Author;
  /** Moves own changes past others' when this copy was behind (CHANGE-LOG-003); without it,
   * they are applied again unchanged. */
  move?: MoveOwn;
  /** Done once `move` can run, for a host that loads it later: a catch-up past others' changes
   * waits for it while own changes are pending, and nothing else does. */
  ready?: PromiseLike<unknown>;
  /** Opens an engine from its content; the built-in engines are opened when it answers none. */
  engines?: OpenEngine;
  /** How this copy's presence reaches others, and theirs this copy. */
  presence?: PresenceChannel;
  /** Values of links to other workbooks. */
  links?: LinkResolver;
  /** Opens each engine when asked (`open`), not every one at once: for an editor, which shows
   * a tab at a time. */
  lazy?: boolean;
  /** Keeps own changes not yet accepted where a copy opened after this one's page closed finds
   * them (CHANGE-LOG-011, `recover`). */
  keep?: KeptChanges;
  /** Commits a burst of edits together: `wait` ms after the last, or `max` ms after the first.
   * Default: each edit is committed at once (at the end of the task that made it). */
  batch?: { wait: number; max: number };
};

/** What a session is doing with its own changes. */
export type SessionStatus =
  /** Own changes wait to be accepted. */
  | 'saving'
  /** Every own change is accepted. */
  | 'saved'
  /** The log folded away changes this copy had not followed: open the workbook again. */
  | 'behind'
  /** An own change no longer applies and was dropped. */
  | 'refused'
  /** The backend could not be reached: own changes wait here, and go with the next commit. */
  | 'offline';

export type SessionChange = {
  change: BookChange;
  /** This copy's own change (an edit, an undo or a redo), or another's. */
  own: boolean;
  /** What the app shows of it, as its commit gave it. */
  history?: CommitNote['history'];
};

/** An own change moved past others' with nothing left of it (CHANGE-LOG-003): `dropped`'s
 * error, which needs no word to the person. */
export const GONE = Symbol('gone');

type Events = {
  change: (change: SessionChange) => void;
  /** Others' changes applied here, together as they came, with their revisions. */
  followed: (accepted: readonly Accepted[]) => void;
  status: (status: SessionStatus) => void;
  presence: (peers: Presence[]) => void;
  /** This copy's author was named anew (`setAuthorName`). */
  author: (author: Author) => void;
  /** The `move` given to `openWorkbook` threw: own changes were applied again unchanged. */
  moveFailed: (error: unknown) => void;
  /** An own change no longer applies and was dropped: `GONE` when moving left nothing of it. */
  dropped: (change: BookChange, error: unknown) => void;
  /** An own change was applied again over others': its reverse is now `reverse`. */
  reversed: (change: BookChange, reverse: BookChange) => void;
};

/** An engine a session opened for a target (a tab's ID, or `sheets`), at the copy's revision. */
export type OpenedEngine<E extends WorkbookEngine = WorkbookEngine> = {
  target: string;
  engine: E;
  /** What the app shows of the changes folded into its content, as the log kept it. */
  history: unknown[];
  /** The history of the changes applied after its content, oldest first. */
  entries: unknown[];
  /** Whether it was opened from a binary checkpoint (so a fold may give only what changed). */
  fromCheckpoint: boolean;
  /** The latest revision that changed it, when it was opened. */
  revision: number;
  /** How many changes were applied after its content: when any, the log's content is behind. */
  applied: number;
  /** A canvas, HTML or slides tab's assets, and their bytes' IDs. */
  assets: CanvasAsset[];
  /** Lets go of it: the copy applies no more changes to it. The caller frees the engine. */
  close(): void;
};

type Opened = Omit<OpenedEngine, 'close'> & {
  users: number;
  mounted: WorkbookEngine;
  /** Changed since it was last folded. */
  unfolded: boolean;
};

/** What an engine may give beyond a change's needs, read to fold it. */
type Foldable = WorkbookEngine & {
  checkpointFull?(): CheckpointDelta;
  assetIds?(): string[];
  assets?(): { id: string }[];
  assetBytes?(id: string): Uint8Array | undefined;
};

type GridsBatch = Parameters<NonNullable<SheetsEngine['applyAccepted']>>[0][number][];

/** Applies others' changes to the grids: accepted, they are not checked for access again. */
function applyAcceptedGrids(grids: Sheets, changes: Readonly<GridsBatch>): void {
  const own = grids.swapAccess(Access.accepted());
  try {
    grids.applyAccepted(changes as Parameters<Sheets['applyAccepted']>[0]);
  } finally {
    grids.swapAccess(own).free();
  }
}

/** The grids as a copy applies changes to them. */
const heldGrids = new WeakMap<Sheets, SheetsEngine>();
function gridsHolder(grids: Sheets): SheetsEngine {
  let held = heldGrids.get(grids);
  if (!held) {
    held = {
      applyPart: (ops, ctx) => grids.applyPart(ops as Parameters<Sheets['applyPart']>[0], ctx),
      shared: grids.shared,
      applyAccepted: (changes) => applyAcceptedGrids(grids, changes),
      lastChange: () => grids.lastChange(),
      setLastChange: (last) => grids.setLastChange(last),
      sheets: () => grids.sheets(),
      toJsonWithAssets: () => grids.toJsonWithAssets(),
      checkpointPacked: () => grids.checkpointPacked(),
    };
    heldGrids.set(grids, held);
  }
  return held;
}

/** An open workbook. Close it (or `await using` it) to commit what is left and free it. */
export class Session implements AsyncDisposable {
  readonly id: string;
  #author: Author;
  /** Where the workbook is kept: a host may open others from it. */
  readonly backend: Backend;
  /** The book and the engines of the tabs open. */
  readonly workbook: Workbook;
  readonly assets: AssetStore;
  readonly #copy: WorkbookCopy;
  readonly #log: WorkbookLog;
  readonly #listeners: { [K in keyof Events]: Set<Events[K]> } = {
    change: new Set(),
    followed: new Set(),
    status: new Set(),
    presence: new Set(),
    author: new Set(),
    moveFailed: new Set(),
    dropped: new Set(),
    reversed: new Set(),
  };
  readonly #channel: PresenceChannel | undefined;
  readonly #links: LinkResolver | undefined;
  readonly #keep: KeptChanges | undefined;
  readonly #batch: { wait: number; max: number } | undefined;
  readonly #engines: OpenEngine | undefined;
  readonly #opened = new Map<string, Opened>();
  readonly #opening = new Map<string, Promise<Opened | undefined>>();
  /** The key each own change not yet accepted is kept under. */
  readonly #kept = new Map<string, string | undefined>();
  #peers: Presence[] = [];
  #unsubscribe: (() => void) | undefined;
  #status: SessionStatus = 'saved';
  #committing: Promise<void> | undefined;
  #timer: ReturnType<typeof setTimeout> | undefined;
  #burst: number | undefined;
  #closed = false;
  /** Own changes' reverses, latest last: undo applies the last; redo, the last undone. */
  #undo: BookChange[] = [];
  #redo: BookChange[] = [];

  /** @internal Made by `openWorkbook`. */
  constructor(
    log: WorkbookLog,
    workbook: Workbook,
    assets: AssetStore,
    revision: number,
    options: OpenWorkbookOptions,
  ) {
    this.id = options.id;
    this.#author = options.author;
    this.backend = options.backend;
    this.workbook = workbook;
    this.assets = assets;
    this.#log = log;
    this.#channel = options.presence;
    this.#links = options.links;
    this.#keep = options.keep;
    this.#batch = options.batch;
    this.#engines = options.engines;
    const forget = (change: Change) => {
      const key = this.#kept.get(change.id);
      if (key !== undefined) this.#keep?.forget(key);
      this.#kept.delete(change.id);
    };
    this.#copy = new WorkbookCopy(log, this.#holder(), revision, {
      ...(options.move && { move: options.move }),
      changed: (applied) => {
        for (const a of applied) {
          for (const part of a.change.parts) {
            const opened = this.#opened.get(partOf(part));
            if (opened) opened.unfolded = true;
          }
        }
        this.#emit('followed', applied);
        for (const a of applied)
          this.#emit('change', {
            change: a.change as BookChange,
            own: false,
            ...(a.history && { history: a.history }),
          });
      },
      dropped: (change, error) => {
        forget(change);
        this.#reversed(change.id, undefined);
        this.#emit('dropped', change as BookChange, error);
        this.#setStatus('refused');
      },
      gone: (change) => {
        forget(change);
        this.#reversed(change.id, undefined);
        this.#emit('dropped', change as BookChange, GONE);
      },
      reversed: (change, reverse) => {
        this.#reversed(change.id, reverse as BookChange);
        this.#emit('reversed', change as BookChange, reverse as BookChange);
      },
      accepted: (changes) => {
        for (const change of changes) forget(change);
      },
      saved: (saved) => this.#setStatus(saved ? 'saved' : 'saving'),
      reopen: () => this.#setStatus('behind'),
      moveFailed: (error) => this.#emit('moveFailed', error),
      contents: () => [
        { of: 'book', json: workbook.book.toJson() },
        ...workbook.targets().flatMap((target) => {
          const json = workbook.engine(target)?.toJson?.();
          return json === undefined ? [] : [{ of: target, json }];
        }),
      ],
    });
    this.#unsubscribe = this.#channel?.subscribe((peers) => {
      this.#peers = peers.filter((p) => p.author.id !== this.author.id);
      this.#emit('presence', this.#peers);
    });
  }

  /** What `applyChange` needs of the workbook, as it is when asked: engines open later count. */
  #holder(): ChangeHolder {
    const workbook = this.workbook;
    const engine = (kind: string, tab: string | undefined) => workbook.holder.engine?.(kind, tab);
    return {
      book: workbook.book,
      engine,
      // The shortcuts a host's `move` reads its checkpoints through.
      document: (tab) => engine('document', tab) as DocumentEngine | undefined,
      canvas: (tab) => engine('canvas', tab) as CanvasEngine | undefined,
      slides: (tab) => engine('slides', tab) as SlidesEngine | undefined,
      has: (target) => target === 'book' || workbook.engine(target) !== undefined,
      get sharedKinds() {
        return workbook.holder.sharedKinds ?? [];
      },
      sheets: () => {
        const grids = workbook.engine('sheets');
        return grids instanceof Sheets ? gridsHolder(grids) : (grids as SheetsEngine | undefined);
      },
    };
  }

  /** Who makes this copy's changes, and is shown to others. */
  get author(): Author {
    return this.#author;
  }

  /** Names this copy's author anew, for its later changes and its presence (`on('author')`
   * tells the host, which may keep it). Its ID stays. */
  setAuthorName(name: string): void {
    if (name === this.#author.name) return;
    this.#author = { ...this.#author, name };
    if (this.#shown) this.#channel?.publish({ ...this.#shown, author: this.#author });
    this.#emit('author', this.#author);
  }

  #shown: { [key: string]: unknown } | undefined;

  /** This copy's presence, and everyone else's (`on('presence')` tells of changes). */
  readonly presence = {
    /** Tells the others what this copy shows: the tab, the selection. */
    set: (state: { [key: string]: unknown }): void => {
      this.#shown = state;
      this.#channel?.publish({ ...state, author: this.author });
    },
    peers: (): Presence[] => [...this.#peers],
  };

  /** Whether the host gave a way for presence to travel (`presence` of `openWorkbook`). */
  get sharesPresence(): boolean {
    return this.#channel !== undefined;
  }

  /**
   * The value a link gives (LINK-REF-001): from this workbook's engines when it names this
   * workbook (its part, the tab, or for a sheet the sheet a sheet tab shows), from `links` when
   * it names another. Throws `CoreError` `not_found` when nothing here can give it.
   */
  async linkValue(ref: LinkReference): Promise<unknown> {
    if (ref.file !== this.id) {
      if (!this.#links)
        throw new CoreError('not_found', `The workbook ${ref.file} is not open here.`);
      return this.#links.get(ref);
    }
    const tab = this.#tabOf(ref);
    await this.#openFor(tab);
    return this.workbook.linkValue(tab, ref.at);
  }

  /** Calls `listener` with a link's value now and each time it changes. Answers how to stop. */
  watchLink(ref: LinkReference, listener: (value: unknown) => void): () => void {
    if (ref.file !== this.id) {
      if (this.#links?.watch) return this.#links.watch(ref, listener);
      void this.#links?.get(ref).then(listener, () => undefined);
      return () => undefined;
    }
    let last: string | undefined;
    const tell = () => {
      let value: unknown;
      try {
        value = this.workbook.linkValue(this.#tabOf(ref), ref.at);
      } catch (error) {
        value = { error: error instanceof CoreError ? error.code : String(error) };
      }
      const json = JSON.stringify(value);
      if (json === last) return;
      last = json;
      listener(value);
    };
    let tab: string | undefined;
    try {
      tab = this.#tabOf(ref);
    } catch {
      // Told as an error by `tell`.
    }
    const kind = this.workbook.book.value.tabs.find((t) => t.id === tab)?.kind;
    if (tab === undefined || this.has(kind === 'sheet' ? 'sheets' : tab)) tell();
    else void this.#openFor(tab).then(tell, tell);
    return this.on('change', tell);
  }

  /** Opens, for good, the engine a tab's link values come from, in a lazy session. */
  async #openFor(tab: string): Promise<void> {
    const kind = this.workbook.book.value.tabs.find((t) => t.id === tab)?.kind;
    const target = kind === 'sheet' ? 'sheets' : tab;
    if (!this.workbook.engine(target)) await this.open(target);
  }

  #tabOf(ref: LinkReference): string {
    const tabs = this.workbook.book.value.tabs;
    const tab = tabs.find((t) => t.id === ref.part) ?? tabs.find((t) => t.part === ref.part);
    if (!tab) throw new CoreError('not_found', `This workbook has no ${ref.part ?? 'part'}.`);
    return tab.id;
  }

  /** The revision this copy has followed the log to. */
  get revision(): number {
    return this.#copy.revision;
  }

  get status(): SessionStatus {
    return this.#status;
  }

  /** Whether every own change has been accepted. */
  get saved(): boolean {
    return this.#copy.saved;
  }

  /** The own changes not yet accepted, oldest first. */
  get pending(): Change[] {
    return this.#copy.pending;
  }

  get canUndo(): boolean {
    return this.#undo.length > 0;
  }

  get canRedo(): boolean {
    return this.#redo.length > 0;
  }

  /** The envelope of a change made now by this copy's author: a new ID, the time in the
   * workbook's timezone (CHANGE-SAME-001). */
  envelope(): Omit<BookChange, 'parts'> {
    return {
      id: crypto.randomUUID(),
      author: this.author,
      time: timeIn(this.workbook.book.value.timezone),
    };
  }

  /** A builder for a change by this copy's author, timed in the workbook's timezone. */
  change(meta: Partial<ChangeMeta> = {}): ChangeBuilder {
    return this.workbook.change({ author: this.author, ...meta });
  }

  /**
   * Applies a change here at once, all or none, and commits it after this copy's earlier ones
   * (CHANGE-LOG-002); kept until the log accepts it. Answers its reverse. Throws, changing
   * nothing, when it does not apply. `note`: what goes with it in the log (the history the app
   * shows, the first content of tabs it adds). `undoable: false` leaves it out of `undo`: for
   * an editor that keeps its own undo.
   */
  edit(
    change: BookChange | ChangeBuilder,
    { note, undoable = true }: { note?: CommitNote | undefined; undoable?: boolean } = {},
  ): BookChange {
    const built = change instanceof ChangeBuilder ? change.build() : change;
    const reverse = this.#copy.edit(built, note) as BookChange;
    this.#own(built, note);
    if (undoable) {
      this.#undo.push(reverse);
      this.#redo = [];
    }
    return reverse;
  }

  /**
   * Commits a change whose parts the caller already applied to the engines open here, as `edit`
   * would have: for an editor that applies its own operations first and builds the change from
   * them. `reverse` is its reverse; `before`, the grids' latest change before it.
   */
  record(
    change: BookChange,
    reverse: BookChange,
    before: string | undefined,
    note?: CommitNote,
  ): void {
    this.#copy.record(change, reverse, before, note);
    this.#own(change, note);
  }

  #own(change: BookChange, note: CommitNote | undefined): void {
    this.#kept.set(change.id, this.#keep?.keep(this.id, change, note));
    for (const part of change.parts) {
      const opened = this.#opened.get(partOf(part));
      if (opened) opened.unfolded = true;
    }
    this.#commit(change.parts.some((p) => p.kind === 'book'));
    this.#emit('change', {
      change,
      own: true,
      ...(note?.history && { history: note.history }),
    });
  }

  /** Takes back this copy's latest change still in its history, as a change of its own. */
  undo(): boolean {
    return this.#step(this.#undo, this.#redo);
  }

  /** Applies again the change `undo` took back last. */
  redo(): boolean {
    return this.#step(this.#redo, this.#undo);
  }

  #step(from: BookChange[], to: BookChange[]): boolean {
    const reverse = from.pop();
    if (!reverse) return false;
    const change: BookChange = { ...reverse, ...this.envelope() };
    to.push(this.#copy.edit(change) as BookChange);
    this.#own(change, undefined);
    return true;
  }

  /** An own change was applied again over others': its reverse in the history is now
   * `reverse`; one dropped leaves it. */
  #reversed(change: string, reverse: BookChange | undefined): void {
    for (const history of [this.#undo, this.#redo]) {
      const at = history.findIndex((r) => r.id === `${change}:undo`);
      if (at < 0) continue;
      if (reverse) history[at] = reverse;
      else history.splice(at, 1);
    }
  }

  /** Called with what happens in the session. Answers how to stop. */
  on<K extends keyof Events>(event: K, listener: Events[K]): () => void {
    const set = this.#listeners[event] as Set<Events[K]>;
    set.add(listener);
    return () => set.delete(listener);
  }

  #emit<K extends keyof Events>(event: K, ...args: Parameters<Events[K]>): void {
    for (const listener of this.#listeners[event] as Set<(...a: Parameters<Events[K]>) => void>)
      listener(...args);
  }

  #setStatus(status: SessionStatus): void {
    if (this.#status === status) return;
    this.#status = status;
    this.#emit('status', status);
  }

  /** Commits at once, or after the burst `batch` waits for. */
  #commit(immediate: boolean): void {
    const now = Date.now();
    if (this.#timer !== undefined) clearTimeout(this.#timer);
    this.#timer = undefined;
    const batch = this.#batch;
    this.#burst ??= now;
    const left = batch ? batch.max - (now - this.#burst) : 0;
    if (!batch || immediate || left <= 0) {
      this.#burst = undefined;
      queueMicrotask(() => void this.flush().catch(() => undefined));
      return;
    }
    this.#timer = setTimeout(
      () => {
        this.#timer = undefined;
        this.#burst = undefined;
        void this.flush().catch(() => undefined);
      },
      Math.min(batch.wait, left),
    );
  }

  /** Whether own changes wait for a burst to end before they are committed. */
  get waiting(): boolean {
    return this.#timer !== undefined;
  }

  /** Commits every own change so far, and waits until each is accepted or refused. */
  flush(): Promise<void> {
    if (this.#timer !== undefined) clearTimeout(this.#timer);
    this.#timer = undefined;
    this.#burst = undefined;
    this.#committing ??= this.#copy
      .flush()
      .catch((error: unknown) => {
        this.#setStatus('offline');
        throw error;
      })
      .finally(() => {
        this.#committing = undefined;
      });
    return this.#committing;
  }

  /** Applies the changes others committed that this copy has not followed yet. */
  catchUp(): Promise<void> {
    return this.#copy.catchUp();
  }

  /** Whether the engine of a target is open here. */
  has(target: string): boolean {
    return this.workbook.engine(target) !== undefined;
  }

  /**
   * Opens the engine of a target (a tab's ID, or `sheets` for every sheet tab) at this copy's
   * revision, or gives the one open; undefined when the log has no content for it. `wrap` gives
   * what the copy applies changes to instead of the engine (an editor that holds back what it
   * only shows). Each `open` is let go with its `close`.
   */
  async open<E extends WorkbookEngine = WorkbookEngine>(
    target: string,
    { wrap }: { wrap?: (engine: E) => WorkbookEngine } = {},
  ): Promise<OpenedEngine<E> | undefined> {
    const rewrap = wrap as ((engine: WorkbookEngine) => WorkbookEngine) | undefined;
    const open = this.#opened.get(target);
    if (open) return this.#use(this.#wrapped(open, rewrap)) as OpenedEngine<E>;
    let opening = this.#opening.get(target);
    if (!opening) {
      const loading = this.#load(
        target,
        wrap as ((engine: WorkbookEngine) => WorkbookEngine) | undefined,
      );
      opening = loading;
      this.#opening.set(target, loading);
      void loading
        .finally(() => {
          if (this.#opening.get(target) === loading) this.#opening.delete(target);
        })
        .catch(() => undefined);
    }
    const opened = await opening;
    return opened && (this.#use(this.#wrapped(opened, rewrap)) as OpenedEngine<E>);
  }

  /**
   * An engine opened without a wrapper (a read: a link's value, a view, an export) and then
   * opened by an editor with one is mounted again, wrapped: the editor then sees every change
   * applied to it. The engine itself is the same.
   */
  #wrapped(opened: Opened, wrap: ((engine: WorkbookEngine) => WorkbookEngine) | undefined) {
    if (!wrap || opened.mounted !== opened.engine) return opened;
    const mounted = wrap(opened.engine);
    const at = opened.target === 'sheets' ? undefined : opened.target;
    if (this.workbook.engine(opened.target) === opened.mounted) {
      this.workbook.unmount(opened.target);
      this.workbook.mount(at, mounted);
    }
    opened.mounted = mounted;
    return opened;
  }

  #use(opened: Opened): OpenedEngine {
    opened.users++;
    let closed = false;
    const { users: _users, mounted: _mounted, unfolded: _unfolded, ...shown } = opened;
    return {
      ...shown,
      close: () => {
        if (closed) return;
        closed = true;
        if (--opened.users > 0 || this.#opened.get(opened.target) !== opened) return;
        this.#opened.delete(opened.target);
        if (this.workbook.engine(opened.target) === opened.mounted)
          this.workbook.unmount(opened.target);
      },
    };
  }

  async #load(
    target: string,
    wrap: ((engine: WorkbookEngine) => WorkbookEngine) | undefined,
  ): Promise<Opened | undefined> {
    const tab = this.workbook.book.value.tabs.find((t) =>
      target === 'sheets' ? t.kind === 'sheet' : t.id === target,
    );
    if (!tab) return undefined;
    let content = await this.#log.content(target);
    // A tab an own change adds is in the log once the change is (CHANGE-LOG-002): commit it,
    // then read it from there, as any tab.
    if (!content && this.#copy.creates(target)) {
      await this.flush().catch(() => undefined);
      content = await this.#log.content(target);
    }
    if (!content) return undefined;
    await fetchAssets(this.#log, this.assets, [
      ...named(content.json, content.assets),
      ...(content.named ?? []),
    ]);
    const own = this.#engines?.(tab.kind, content, this.assets);
    // A built-in engine's wasm is fetched and started the first time a tab needs it.
    const wasm = WASM[tab.kind];
    if (!own && wasm) await load({ engines: [wasm] });
    const engine = own ?? builtIn(tab.kind, content, this.assets);
    const mounted = wrap ? wrap(engine) : engine;
    const assets = [...(content.assets ?? [])];
    const entries: unknown[] = [];
    let applied = 0;
    let revision = content.revision;
    try {
      // The changes after its content, up to this copy's revision, with their history.
      let at = content.revision;
      while (at < this.#copy.revision) {
        const after = await this.#log.changesAfter(at);
        if (!after) throw new Error('The workbook changed too much to follow: open it again.');
        const upTo = after.filter((a) => a.revision <= this.#copy.revision);
        if (!upTo.length) break;
        const scratch: ChangeHolder = {
          book: this.workbook.book,
          engine: (kind, t) =>
            (t ?? kind) === target && mounted.kind === kind ? mounted : undefined,
          has: (t) => t === target,
        };
        const batch: GridsBatch = [];
        for (const { revision: rev, change, history } of upTo) {
          const parts = change.parts.filter((p) => partOf(p) === target);
          if (!parts.length) continue;
          if (engine instanceof Sheets) {
            for (const part of parts)
              batch.push({
                id: change.id,
                time: change.time,
                ops: part.ops as GridsBatch[number]['ops'],
              });
          } else applyChange(change, scratch, { only: (e) => e === target, accepted: true });
          applied++;
          revision = rev;
          for (const h of history ?? []) if (h.tab === target) entries.push(...h.entries);
          for (const part of parts)
            assets.push(...addedAssets(part.ops as Parameters<typeof addedAssets>[0]));
        }
        if (batch.length && engine instanceof Sheets) applyAcceptedGrids(engine, batch);
        at = upTo.at(-1)?.revision ?? at;
      }
    } catch (error) {
      engine.free?.();
      throw error;
    }
    // Mounted with no wait after the last change applied: none comes between.
    this.workbook.mount(target === 'sheets' ? undefined : target, mounted);
    // Own changes not yet accepted that were made to it while it was closed here.
    for (const change of this.#copy.pending) {
      if (!change.parts.some((p) => partOf(p) === target)) continue;
      try {
        applyChange(change, this.#holder(), { only: (e) => e === target, accepted: true });
      } catch {
        // It is refused when the log answers.
      }
    }
    const opened: Opened = {
      target,
      engine,
      mounted,
      history: content.history ?? [],
      entries,
      fromCheckpoint: content.checkpoint !== undefined,
      revision,
      applied,
      assets,
      unfolded: applied > 0,
      users: 0,
    };
    this.#opened.set(target, opened);
    if (engine instanceof Sheets) this.#heal(engine);
    return opened;
  }

  /** A workbook whose sheet tabs differ from its grids' sheets is brought to the grids
   * (CHANGE-LOG-009). */
  #heal(grids: Sheets): void {
    try {
      this.workbook.book.checkParts(['sheet'], gridSheets(grids));
    } catch {
      try {
        const ops = bookOpsForGrids(this.workbook.book.value, grids.sheets());
        if (ops.length) this.edit(this.change().book(ops), { undoable: false });
      } catch {
        // Left as it is: a change to its sheet tabs will say what is wrong.
      }
    }
  }

  /**
   * Runs `run` without the engine at `target` open: for a change that removes the last tab it
   * backs (the last sheet tab, which the grids would refuse). Done, it stays closed and the
   * caller frees it; refused, it is open again.
   */
  without<T>(target: string, run: () => T): T {
    const opened = this.#opened.get(target);
    const engine = this.workbook.unmount(target);
    try {
      const result = run();
      if (opened) this.#opened.delete(target);
      return result;
    } catch (error) {
      if (engine) this.workbook.mount(target === 'sheets' ? undefined : target, engine);
      throw error;
    }
  }

  /**
   * Keeps bytes in this session's store and the backend's: for content that names them and goes
   * to the backend with no change carrying them (a `fold`'s or a version's `assets`, which name
   * bytes the backend must hold, CHANGE-ASSET-003). Answers their asset ID.
   */
  async putAsset(bytes: Uint8Array): Promise<string> {
    this.assets.put(bytes);
    return this.#log.assets.put(bytes);
  }

  /** An asset's bytes: from this session's store, else from the backend's, then kept in the
   * store. Undefined when neither has them. For content no open engine names (a version). */
  async readAsset(id: string): Promise<Uint8Array | undefined> {
    const kept = this.assets.get(id);
    if (kept) return kept;
    const bytes = await this.#log.assets.get(id);
    if (bytes) this.assets.put(bytes);
    return bytes;
  }

  /** The versions the backend keeps of an engine's content, newest first; none without. */
  async versions(of: string): Promise<Version[]> {
    return (await this.#log.versions?.(of)) ?? [];
  }

  /** Keeps a version of an engine's content now; answers the versions (none without). */
  async saveVersion(
    of: string,
    content: { json: string; assets?: CanvasAsset[] },
  ): Promise<Version[]> {
    return (await this.#log.saveVersion?.(of, content)) ?? [];
  }

  /** Whether the backend keeps versions. */
  get keepsVersions(): boolean {
    return this.#log.versions !== undefined;
  }

  /** Whether the backend keeps binary checkpoints: `fold` then takes `CheckpointContent`. */
  get foldsCheckpoints(): boolean {
    return this.#log.foldCheckpoints !== undefined;
  }

  /**
   * Gives the backend engines' content at `revision` (by default this copy's), to fold the
   * changes up to it into (CHANGE-LOG-006): once every own change is accepted, and for a backend
   * that folds. Read the content and the revision together, with no wait between. A
   * `CheckpointContent` goes as JSON, read from the engine open, to a backend without
   * checkpoints. Answers whether it was given.
   */
  async fold(
    contents: (Content | CheckpointContent)[],
    revision: number = this.revision,
  ): Promise<boolean> {
    if (!this.saved || !contents.length) return false;
    const binary = contents.filter(isCheckpoint);
    const json: Content[] = contents.filter((c): c is Content => !isCheckpoint(c));
    if (binary.length && this.#log.foldCheckpoints) {
      await this.#log.foldCheckpoints(revision, binary);
    } else {
      for (const { checkpoint: _, named: __, version, ...rest } of binary) {
        const engine = this.#opened.get(rest.of)?.engine ?? this.workbook.engine(rest.of);
        const text = engine?.toJson?.();
        if (text !== undefined)
          json.push({ ...rest, json: text, ...(version && { version: true }) });
      }
    }
    if (json.length) {
      if (!this.#log.fold) return false;
      await this.#log.fold(revision, json);
    }
    for (const content of contents) {
      const opened = this.#opened.get(content.of);
      if (opened && revision >= this.revision) opened.unfolded = false;
    }
    return true;
  }

  /** Folds every engine open here that changed since it was last folded. */
  async #foldOpen(): Promise<void> {
    if (!this.saved) return;
    const revision = this.revision;
    const changed = [...this.#opened.values()].filter((o) => o.unfolded);
    const contents: (Content | CheckpointContent)[] = [];
    for (const opened of changed) {
      const engine = opened.engine as Foldable;
      const assets =
        engine.assets && engine.assetBytes
          ? await contentAssets(
              this.#log.assets,
              engine as Parameters<typeof contentAssets>[1],
              new Map(opened.assets.map((a) => [a.id, a.asset])),
            )
          : undefined;
      const history = [...opened.history, ...opened.entries];
      const shared = {
        of: opened.target,
        ...(assets && { assets }),
        ...(opened.target !== 'sheets' && history.length && { history }),
      };
      if (this.foldsCheckpoints && engine.checkpointFull) {
        contents.push({
          ...shared,
          checkpoint: engine.checkpointFull(),
          ...(engine.assetIds && { named: engine.assetIds() }),
        });
      } else {
        const json = engine.toJson?.();
        if (json !== undefined) contents.push({ ...shared, json });
      }
    }
    if (contents.length) await this.fold(contents, revision);
  }

  /**
   * Commits the changes copies of this workbook left kept when their page closed first
   * (CHANGE-LOG-011, `keep`): each is applied on top as an own change; one that no longer
   * applies, or one already accepted, is let go.
   */
  async recover(): Promise<void> {
    const keep = this.#keep;
    if (!keep) return;
    await keep.left(this.id, async (left) => {
      if (!left.length) return;
      const done = (await this.#log.accepted?.(left.map((k) => k.change.id))) ?? new Set();
      const open = left.filter((k) => !done.has(k.change.id));
      const targets = new Set(
        open.flatMap((k) => k.change.parts.map(partOf).filter((t) => t !== 'book')),
      );
      const borrowed: OpenedEngine[] = [];
      try {
        for (const target of targets) {
          const opened = await this.open(target).catch(() => undefined);
          if (opened) borrowed.push(opened);
        }
        for (const kept of left) {
          if (!done.has(kept.change.id)) {
            try {
              this.#copy.edit(kept.change, kept.note);
              this.#own(kept.change as BookChange, kept.note);
            } catch {
              // It no longer applies: an edit elsewhere replaced it.
            }
          }
          keep.forget(kept.key);
        }
        await this.flush().catch(() => undefined);
        await this.#foldOpen().catch(() => undefined);
      } finally {
        for (const opened of borrowed) {
          const last = this.#opened.get(opened.target)?.users === 1;
          opened.close();
          if (last) opened.engine.free?.();
        }
      }
    });
  }

  /** Whether it was closed: its engines are freed. */
  get closed(): boolean {
    return this.#closed;
  }

  /** Commits what is left, folds what changed, and frees it all. */
  async close(): Promise<void> {
    if (this.#closed) return;
    this.#closed = true;
    try {
      await this.flush();
      await this.#foldOpen();
    } finally {
      if (this.#timer !== undefined) clearTimeout(this.#timer);
      this.#unsubscribe?.();
      this.#copy[Symbol.dispose]();
      await this.#log[Symbol.asyncDispose]();
      this.workbook[Symbol.dispose]();
      this.#opened.clear();
    }
  }

  [Symbol.asyncDispose](): Promise<void> {
    return this.close();
  }
}

function isCheckpoint(content: Content | CheckpointContent): content is CheckpointContent {
  return (
    content.checkpoint !== undefined &&
    !(content.checkpoint instanceof Uint8Array) &&
    (content as Partial<Content>).json === undefined
  );
}

/** The wasm module each built-in kind of tab's engine runs in. */
const WASM: Partial<Record<string, 'docs' | 'sheets' | 'canvas' | 'slides'>> = {
  document: 'docs',
  sheet: 'sheets',
  canvas: 'canvas',
  html: 'canvas',
  slides: 'slides',
};

/** The engines a tab of each built-in kind is opened as. */
function builtIn(kind: string, content: EngineContent, assets: AssetStore): WorkbookEngine {
  const options = { assets };
  const packed = content.checkpoint;
  const delta =
    packed === undefined
      ? undefined
      : packed instanceof Uint8Array
        ? unpackCheckpoint(packed)
        : packed;
  const chunks = delta && new Map(delta.dirty);
  switch (kind) {
    case 'document':
      return delta && chunks
        ? Document.fromCheckpoint(delta.manifest, chunks, options)
        : Document.fromJson(content.json, options);
    case 'sheet':
      return delta && chunks
        ? Sheets.fromCheckpoint(delta.manifest, chunks, options)
        : Sheets.fromJson(content.json, options);
    case 'canvas':
    case 'html':
      return delta && chunks
        ? Canvas.fromCheckpoint(delta.manifest, chunks, options)
        : Canvas.fromJson(content.json, canvasBytes(content, assets), options);
    case 'slides':
      return delta && chunks
        ? Deck.fromCheckpoint(delta.manifest, chunks, options)
        : Deck.fromJson(content.json, canvasBytes(content, assets), options);
    default:
      throw new Error(`No engine opens a tab of kind ${kind}: give openWorkbook its engines.`);
  }
}

/** A canvas's assets' bytes by the canvas's own asset IDs, from the store. */
function canvasBytes(content: EngineContent, assets: AssetStore): Map<string, Uint8Array> {
  const bytes = new Map<string, Uint8Array>();
  for (const { id, asset } of content.assets ?? []) {
    const kept = assets.get(asset);
    if (kept) bytes.set(id, kept);
  }
  return bytes;
}

/** The asset IDs a JSON value names, including a canvas's kept-apart assets. */
function named(json: string, assets?: readonly CanvasAsset[]): string[] {
  return [...new Set([...namedAssets(json), ...(assets ?? []).map((a) => a.asset)])];
}

/** Puts the bytes the log has of `ids` that the store lacks into the store. */
async function fetchAssets(log: WorkbookLog, store: AssetStore, ids: readonly string[]) {
  const missing = ids.filter((id) => !store.has(id));
  await Promise.all(
    missing.map(async (id) => {
      const bytes = await log.assets.get(id);
      if (bytes) store.put(bytes);
    }),
  );
}

/**
 * The log as this copy commits to it and follows it: the asset bytes a change names are given
 * to the log before the change (CHANGE-ASSET-001), and others' changes are told once the bytes
 * they name are in the store, and once `beforeMove` is done (a host's `move` loading).
 */
function withAssets(
  log: WorkbookLog,
  store: AssetStore,
  beforeMove: () => PromiseLike<unknown> | undefined,
): WorkbookLog {
  const given = new Set<string>();
  let chain = Promise.resolve();
  const { accepted, fold, foldCheckpoints, versions, saveVersion } = log;
  return {
    id: log.id,
    assets: log.assets,
    open: () => log.open(),
    content: (of) => log.content(of),
    async commit(revision, changes, notes) {
      const ids = named(JSON.stringify([changes, notes])).filter((id) => !given.has(id));
      if (ids.length) {
        const held = await log.assets.has(ids);
        for (const id of ids) {
          const bytes = held.has(id) ? undefined : store.get(id);
          if (bytes) await log.assets.put(bytes);
          given.add(id);
        }
      }
      const result = await log.commit(revision, changes, notes);
      if ('behind' in result)
        await Promise.all([
          fetchAssets(log, store, named(JSON.stringify(result.behind))),
          beforeMove(),
        ]);
      return result;
    },
    async changesAfter(revision) {
      const after = await log.changesAfter(revision);
      if (after) await fetchAssets(log, store, named(JSON.stringify(after)));
      if (after?.length) await beforeMove();
      return after;
    },
    ...(accepted && { accepted: (ids: readonly string[]) => accepted.call(log, ids) }),
    follow: (listener) =>
      log.follow((all) => {
        chain = chain
          .then(() => fetchAssets(log, store, named(JSON.stringify(all))))
          .then(() => beforeMove())
          .then(
            () => listener(all),
            () => listener(all),
          );
      }),
    ...(fold && { fold: (revision: number, c: Content[]) => fold.call(log, revision, c) }),
    ...(foldCheckpoints && {
      foldCheckpoints: (revision: number, c: CheckpointContent[]) =>
        foldCheckpoints.call(log, revision, c),
    }),
    ...(versions && { versions: (of: string) => versions.call(log, of) }),
    ...(saveVersion && {
      saveVersion: (of: string, c: { json: string; assets?: CanvasAsset[] }) =>
        saveVersion.call(log, of, c),
    }),
    [Symbol.asyncDispose]: () => log[Symbol.asyncDispose](),
  };
}

/** The target an engine of a tab is mounted at: the tab's ID, or `sheets` for every sheet. */
const targetOf = (tab: Tab): string => (tab.kind === 'sheet' ? 'sheets' : tab.id);

/**
 * Opens a workbook from a backend: its book, and a copy that commits this session's changes and
 * follows others'. Every tab's engine is opened and brought to the log's latest revision, or with
 * `lazy`, each when `open` asks for it.
 */
export async function openWorkbook(options: OpenWorkbookOptions): Promise<Session> {
  const raw = options.backend.open(options.id);
  const assets = new AssetStore();
  // A move is needed only while own changes wait to be accepted.
  let session: Session | undefined;
  const { ready } = options;
  const log = withAssets(raw, assets, () =>
    ready && session && !session.saved ? ready : undefined,
  );
  try {
    const opened = await log.open();
    await fetchAssets(log, assets, named(JSON.stringify(opened.changes)));
    const book = Book.from(opened.book);
    for (const accepted of opened.changes)
      for (const part of accepted.change.parts) if (part.kind === 'book') book.apply(part.ops);
    session = new Session(log, new Workbook(book), assets, opened.revision, options);
    if (!options.lazy) {
      for (const target of new Set(book.value.tabs.map(targetOf))) await session.open(target);
    }
    return session;
  } catch (error) {
    await raw[Symbol.asyncDispose]();
    throw error;
  }
}
