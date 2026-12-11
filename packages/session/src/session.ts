// An open workbook over any backend (docs/vision.md, layer 3): its book and engines in a
// `Workbook`, a `WorkbookCopy` that commits this copy's changes in order and applies others',
// asset bytes carried with the changes that name them, and an undo history of this copy's own
// changes. It runs wherever the engines do: a browser, a worker, Node.

import {
  AssetStore,
  CoreError,
  Document,
  namedAssets,
  unpackCheckpoint,
  type CheckpointDelta,
  type LinkReference,
} from '@usual-office/core';
import type { Accepted, Backend, CanvasAsset, WorkbookLog } from '@usual-office/core/backend';
import {
  Book,
  ChangeBuilder,
  timeIn,
  Workbook,
  type Author,
  type BookChange,
  type ChangeMeta,
  type Tab,
  type WorkbookEngine,
} from '@usual-office/core/book';
import { Canvas } from '@usual-office/core/canvas';
import { Sheets } from '@usual-office/core/sheets';
import { Deck } from '@usual-office/core/slides';

import { WorkbookCopy, type MoveOwn } from './copy.ts';

/** One engine's content as a log gives it. */
export type EngineContent = {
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
  /** Opens an engine from its content; the built-in engines are opened when it answers none. */
  engines?: OpenEngine;
  /** How this copy's presence reaches others, and theirs this copy. */
  presence?: PresenceChannel;
  /** Values of links to other workbooks. */
  links?: LinkResolver;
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
  | 'refused';

export type SessionChange = {
  change: BookChange;
  /** This copy's own change (an edit, an undo or a redo), or another's. */
  own: boolean;
};

type Events = {
  change: (change: SessionChange) => void;
  status: (status: SessionStatus) => void;
  presence: (peers: Presence[]) => void;
  /** The `move` given to `openWorkbook` threw: own changes were applied again unchanged. */
  moveFailed: (error: unknown) => void;
};

/** An open workbook. Close it (or `await using` it) to commit what is left and free it. */
export class Session implements AsyncDisposable {
  readonly id: string;
  readonly author: Author;
  /** The book and the engines of every tab. */
  readonly workbook: Workbook;
  readonly assets: AssetStore;
  readonly #copy: WorkbookCopy;
  readonly #listeners: { [K in keyof Events]: Set<Events[K]> } = {
    change: new Set(),
    status: new Set(),
    presence: new Set(),
    moveFailed: new Set(),
  };
  readonly #channel: PresenceChannel | undefined;
  readonly #links: LinkResolver | undefined;
  #peers: Presence[] = [];
  #unsubscribe: (() => void) | undefined;
  #status: SessionStatus = 'saved';
  /** Own changes' reverses, latest last: undo applies the last; redo, the last undone. */
  #undo: BookChange[] = [];
  #redo: BookChange[] = [];

  /** @internal Made by `openWorkbook`. */
  constructor(
    id: string,
    author: Author,
    workbook: Workbook,
    assets: AssetStore,
    copy: WorkbookCopy,
    options: Pick<OpenWorkbookOptions, 'presence' | 'links'> = {},
  ) {
    this.id = id;
    this.author = author;
    this.workbook = workbook;
    this.assets = assets;
    this.#copy = copy;
    this.#channel = options.presence;
    this.#links = options.links;
    this.#unsubscribe = this.#channel?.subscribe((peers) => {
      this.#peers = peers.filter((p) => p.author.id !== author.id);
      this.#emit('presence', this.#peers);
    });
  }

  /** This copy's presence, and everyone else's (`on('presence')` tells of changes). */
  readonly presence = {
    /** Tells the others what this copy shows: the tab, the selection. */
    set: (state: Record<string, unknown>): void => {
      this.#channel?.publish({ ...state, author: this.author });
    },
    peers: (): Presence[] => [...this.#peers],
  };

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
    return this.workbook.linkValue(this.#tabOf(ref), ref.at);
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
    tell();
    return this.on('change', tell);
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

  get canUndo(): boolean {
    return this.#undo.length > 0;
  }

  get canRedo(): boolean {
    return this.#redo.length > 0;
  }

  /** A builder for a change by this copy's author, timed in the workbook's timezone. */
  change(meta: Partial<ChangeMeta> = {}): ChangeBuilder {
    return this.workbook.change({ author: this.author, ...meta });
  }

  /**
   * Applies a change here at once, all or none, and commits it after this copy's earlier ones
   * (CHANGE-LOG-002); kept until the log accepts it. Answers its reverse, and makes it the step
   * `undo` takes back. Throws, changing nothing, when it does not apply.
   */
  edit(change: BookChange | ChangeBuilder): BookChange {
    const built = change instanceof ChangeBuilder ? change.build() : change;
    const reverse = this.#apply(built);
    this.#undo.push(reverse);
    this.#redo = [];
    return reverse;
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
    const change: BookChange = {
      ...reverse,
      id: crypto.randomUUID(),
      author: this.author,
      time: timeIn(this.workbook.book.value.timezone),
    };
    to.push(this.#apply(change));
    return true;
  }

  #apply(change: BookChange): BookChange {
    const reverse = this.#copy.edit(change) as BookChange;
    this.#emit('change', { change, own: true });
    return reverse;
  }

  /** Called with every change this copy shows, its own and others', in order. Answers how to
   * stop. */
  on<K extends keyof Events>(event: K, listener: Events[K]): () => void {
    const set = this.#listeners[event] as Set<Events[K]>;
    set.add(listener);
    return () => set.delete(listener);
  }

  #emit<K extends keyof Events>(event: K, ...args: Parameters<Events[K]>): void {
    for (const listener of this.#listeners[event] as Set<(...a: Parameters<Events[K]>) => void>)
      listener(...args);
  }

  /** @internal */
  setStatus(status: SessionStatus): void {
    if (this.#status === status) return;
    this.#status = status;
    this.#emit('status', status);
  }

  /** @internal The host's `move` threw. */
  moveFailed(error: unknown): void {
    this.#emit('moveFailed', error);
  }

  /** @internal Others' changes, applied. */
  others(applied: readonly Accepted[]): void {
    for (const a of applied) this.#emit('change', { change: a.change as BookChange, own: false });
  }

  /** @internal An own change was applied again over others': its reverse in the history is
   * now `reverse`; one dropped leaves it. */
  reversed(change: string, reverse: BookChange | undefined): void {
    for (const history of [this.#undo, this.#redo]) {
      const at = history.findIndex((r) => r.id === `${change}:undo`);
      if (at < 0) continue;
      if (reverse) history[at] = reverse;
      else history.splice(at, 1);
    }
  }

  /** Waits until every own change so far is accepted, or refused. */
  flush(): Promise<void> {
    return this.#copy.flush();
  }

  /** Commits what is left, gives the backend the engines' content to fold, and frees it all. */
  async close(): Promise<void> {
    try {
      await this.#copy.flush();
      await this.#copy.fold();
    } finally {
      this.#unsubscribe?.();
      this.#copy[Symbol.dispose]();
      await this.#copy.log[Symbol.asyncDispose]();
      this.workbook[Symbol.dispose]();
    }
  }

  [Symbol.asyncDispose](): Promise<void> {
    return this.close();
  }
}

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
        : Deck.fromJson(content.json, undefined, options);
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
 * they name are in the store.
 */
function withAssets(log: WorkbookLog, store: AssetStore): WorkbookLog {
  const given = new Set<string>();
  let chain = Promise.resolve();
  const { accepted: acceptedOf, fold } = log;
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
      return log.commit(revision, changes, notes);
    },
    async changesAfter(revision) {
      const after = await log.changesAfter(revision);
      if (after) await fetchAssets(log, store, named(JSON.stringify(after)));
      return after;
    },
    ...(acceptedOf && { accepted: (ids: readonly string[]) => acceptedOf.call(log, ids) }),
    follow: (listener) =>
      log.follow((accepted) => {
        chain = chain
          .then(() => fetchAssets(log, store, named(JSON.stringify(accepted))))
          .then(
            () => listener(accepted),
            () => listener(accepted),
          );
      }),
    ...(fold && {
      fold: (revision: number, contents: Parameters<typeof fold>[1]) =>
        fold.call(log, revision, contents),
    }),
    [Symbol.asyncDispose]: () => log[Symbol.asyncDispose](),
  };
}

/** The target an engine of a tab is mounted at: the tab's ID, or `sheets` for every sheet. */
const targetOf = (tab: Tab): string => (tab.kind === 'sheet' ? 'sheets' : tab.id);

/**
 * Opens a workbook from a backend: its book, every tab's engine brought to the log's latest
 * revision, and a copy that commits this session's changes and follows others'.
 */
export async function openWorkbook(options: OpenWorkbookOptions): Promise<Session> {
  const { backend, id, author, move, engines } = options;
  const raw = backend.open(id);
  const assets = new AssetStore();
  const log = withAssets(raw, assets);
  try {
    const opened = await log.open();
    const book = Book.from(opened.book);
    for (const accepted of opened.changes)
      for (const part of accepted.change.parts) if (part.kind === 'book') book.apply(part.ops);
    const workbook = new Workbook(book);
    const contents = new Map<string, { kind: string; revision: number; content: EngineContent }>();
    for (const tab of book.value.tabs) {
      const target = targetOf(tab);
      if (contents.has(target)) continue;
      const content = await log.content(target);
      if (!content) continue;
      contents.set(target, { kind: tab.kind, revision: content.revision, content });
    }
    await fetchAssets(
      log,
      assets,
      [...contents.values()].flatMap((c) => named(c.content.json, c.content.assets)),
    );
    for (const [target, { kind, content }] of contents) {
      const engine = engines?.(kind, content, assets) ?? builtIn(kind, content, assets);
      workbook.mount(target === 'sheets' ? undefined : target, engine);
    }
    let session: Session | undefined;
    const copy = new WorkbookCopy(log, workbook.holder, opened.revision, {
      ...(move && { move }),
      changed: (applied) => session?.others(applied),
      dropped: (change) => {
        session?.reversed(change.id, undefined);
        session?.setStatus('refused');
      },
      reversed: (change, reverse) => session?.reversed(change.id, reverse as BookChange),
      saved: (saved) => session?.setStatus(saved ? 'saved' : 'saving'),
      reopen: () => session?.setStatus('behind'),
      moveFailed: (error) => session?.moveFailed(error),
      contents: () => [
        { of: 'book', json: book.toJson() },
        ...workbook.targets().flatMap((target) => {
          const json = workbook.engine(target)?.toJson?.();
          return json === undefined ? [] : [{ of: target, json }];
        }),
      ],
    });
    session = new Session(id, author, workbook, assets, copy, {
      ...(options.presence && { presence: options.presence }),
      ...(options.links && { links: options.links }),
    });
    // Each engine was opened at its content's revision: the changes after it are applied.
    for (const [target, { revision }] of contents) await copy.attach(target, revision);
    return session;
  } catch (error) {
    await raw[Symbol.asyncDispose]();
    throw error;
  }
}
