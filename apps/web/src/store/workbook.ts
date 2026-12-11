// One open copy of a workbook per page (spec/changes "The log", decision 0038): its book, the
// grids once loaded, and the `WorkbookCopy` that commits this page's changes to the workbook's
// log and applies the changes other pages commit. The tab structure functions of storage.ts and
// the sheet editor both change the workbook through it.

import {
  addAsset,
  assetBytes,
  clearPageAssets,
  Document,
  evictPageAssets,
  loadDocs,
} from '@usual-office/core';
import type {
  Accepted,
  CanvasAsset,
  CommitNote,
  WorkbookSession,
} from '@usual-office/core/backend';
import {
  applyChange,
  Book,
  partOf,
  type BookOp,
  type BookValue,
  type CanvasEngine,
  type Change,
  type ChangeHolder,
  type DocumentEngine,
  type Part,
  type SlidesEngine,
  type Tab,
  type Time,
} from '@usual-office/core/book';
import { Canvas, loadCanvas, type Op as CanvasOp } from '@usual-office/core/canvas';
import { WorkbookCopy } from '@usual-office/core/copy';
import { Access, loadSheets, Workbook } from '@usual-office/core/sheets';
import { Deck, loadSlides, type Op as SlidesOp } from '@usual-office/core/slides';

import { withEdit } from '../doc/changes/history.ts';
import { revokeImageUrls } from '../image.ts';
import { forgetAdded } from './addedTab.ts';
import { currentAuthor } from '../editor/comments/author.ts';
import {
  loadPictureAssetIds,
  loadPictureAssets,
  readCanvasAssets,
  type HistoryEntry,
  type SheetVersion,
} from '../storage.ts';
import { awaitPluginsReady, plugins } from '../plugins.ts';
import {
  addedAssets,
  applySheets,
  collectAcceptedAssets,
  collectChangeAssets,
  hydrateCanvas,
  LocalSession,
  slidesEngine,
  type StoredCheckpoint,
} from './local.ts';

const offsetFormatters = new Map<string, Intl.DateTimeFormat>();

/** The workbook timezone's offset from UTC at an instant, in minutes (CHANGE-SAME-001). */
export function offsetMinutes(timeZone: string, ms: number): number {
  try {
    let formatter = offsetFormatters.get(timeZone);
    if (!formatter) {
      formatter = new Intl.DateTimeFormat('en-US', {
        timeZone,
        hourCycle: 'h23',
        year: 'numeric',
        month: 'numeric',
        day: 'numeric',
        hour: 'numeric',
        minute: 'numeric',
        second: 'numeric',
      });
      offsetFormatters.set(timeZone, formatter);
    }
    const parts = formatter.formatToParts(ms);
    const get = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0);
    const local = Date.UTC(
      get('year'),
      get('month') - 1,
      get('day'),
      get('hour'),
      get('minute'),
      get('second'),
    );
    return Math.round((local - Math.floor(ms / 1000) * 1000) / 60_000);
  } catch {
    return -new Date(ms).getTimezoneOffset();
  }
}

const AUTHOR_ID_KEY = 'usual-office.author-id';
/** This device's person, as a change names its author (CHANGE-ENV-001). */
export function author(): Change['author'] {
  let id: string | null = null;
  try {
    id = localStorage.getItem(AUTHOR_ID_KEY);
    if (!id) {
      id = crypto.randomUUID();
      localStorage.setItem(AUTHOR_ID_KEY, id);
    }
  } catch {
    id ??= 'device';
  }
  return { id, kind: 'person', name: currentAuthor() };
}

/** A change's envelope without its parts: what an editor applies its operations under. */
export type Envelope = Omit<Change, 'parts'>;

// Changes not yet accepted are kept in localStorage, which is written at once, until they are:
// a page closed before its commit is answered leaves them there, and the next page to open the
// workbook commits them (CHANGE-LOG-011). Each page holds a lock while it lives, so the changes
// of a page still open are left to it.
const PENDING = 'usual-office-changes/1/';
const PAGE = crypto.randomUUID();
const pageLock = (page: string) => 'usual-office-page/' + page;
void globalThis.navigator?.locks
  ?.request(pageLock(PAGE), () => new Promise<void>(() => undefined))
  .catch(() => undefined);
let order = 0;
type Kept = { change: Change; note?: CommitNote | undefined };

function keep(book: string, kept: Kept): string | undefined {
  order = Math.max(order + 1, Date.now() * 1000);
  const key = `${PENDING}${book}/${PAGE}/${String(order).padStart(17, '0')}`;
  try {
    localStorage.setItem(key, JSON.stringify(kept));
    return key;
  } catch {
    // The localStorage quota is smaller than IndexedDB's: a large change is kept only there.
    return undefined;
  }
}
function forget(key: string | undefined) {
  if (!key) return;
  try {
    localStorage.removeItem(key);
  } catch {
    // Nothing to forget.
  }
}
/** The changes other pages kept for a workbook, oldest first: `[key, page]`. */
function keptByOthers(book: string): [string, string][] {
  try {
    const prefix = PENDING + book + '/';
    return Object.keys(localStorage)
      .filter((key) => key.startsWith(prefix))
      .map((key): [string, string] => [key, key.slice(prefix.length).split('/')[0] ?? ''])
      .filter(([, page]) => page !== PAGE)
      .toSorted(([a], [b]) => (a.split('/').at(-1) ?? '').localeCompare(b.split('/').at(-1) ?? ''));
  } catch {
    return [];
  }
}

/** The grid sheets as the book model checks its sheet tabs against them (CHANGE-BOOK-004). */
export function gridSheets(grids: Pick<Workbook, 'sheets'>) {
  return grids
    .sheets()
    .map(({ id, name, color, hidden }) => ({ id, name, hidden, ...(color && { color }) }));
}

type GridSheet = { id: string; name: string; color?: string | null; hidden: boolean };

/**
 * The book operations that bring the sheet tabs to the grids' sheets (CHANGE-BOOK-004), for an
 * edit made in the grids: a removed sheet's tab goes; a new sheet's tab is added after the tab
 * of the sheet before it (in its group when the tabs around it share one); names, colours and
 * hidden state follow; and the sheet tabs take the grids' order, in the places sheet tabs had.
 */
export function bookOpsForGrids(
  value: BookValue,
  grids: readonly GridSheet[],
  tabId: () => string = () => crypto.randomUUID(),
): BookOp[] {
  const ops: BookOp[] = [];
  const bySheet = new Map(grids.map((g) => [g.id, g]));
  let tabs: Tab[] = value.tabs.map((t) => ({ ...t }));
  for (const t of tabs)
    if (t.kind === 'sheet' && !bySheet.has(t.sheet ?? ''))
      ops.push({ type: 'removeTab', id: t.id });
  tabs = tabs.filter((t) => t.kind !== 'sheet' || bySheet.has(t.sheet ?? ''));
  for (const t of tabs) {
    const g = t.kind === 'sheet' ? bySheet.get(t.sheet ?? '') : undefined;
    if (!g) continue;
    if (t.name !== g.name) ops.push({ type: 'renameTab', id: t.id, name: g.name });
    if ((t.color ?? null) !== (g.color ?? null))
      ops.push({ type: 'setTabColor', id: t.id, color: g.color ?? null });
    if (!!t.hidden !== g.hidden) ops.push({ type: 'setTabHidden', id: t.id, hidden: g.hidden });
  }
  const tabOf = (sheet: string) => tabs.find((t) => t.sheet === sheet);
  for (const [i, g] of grids.entries()) {
    if (tabOf(g.id)) continue;
    const before = grids
      .slice(0, i)
      .toReversed()
      .map((s) => tabOf(s.id))
      .find(Boolean);
    const after = grids
      .slice(i + 1)
      .map((s) => tabOf(s.id))
      .find(Boolean);
    const at = before ? tabs.indexOf(before) + 1 : after ? tabs.indexOf(after) : tabs.length;
    const left = tabs[at - 1]?.group;
    const right = tabs[at]?.group;
    const group = left && right && left.id === right.id ? left : undefined;
    const tab: Tab = {
      id: tabId(),
      kind: 'sheet',
      name: g.name,
      sheet: g.id,
      ...(group && { group }),
      ...(g.color && { color: g.color }),
      ...(g.hidden && { hidden: true }),
    };
    tabs.splice(at, 0, tab);
    ops.push({ type: 'addTab', tab, at });
  }
  // The sheet tabs in the grids' order, in the places sheet tabs have, each taking the group
  // of the place it takes so that groups stay together.
  const places = tabs.flatMap((t, i) => (t.kind === 'sheet' ? [i] : []));
  const target = [...tabs];
  const groups = places.map((i) => tabs[i]?.group);
  for (const [n, g] of grids.entries()) {
    const place = places[n];
    const tab = tabOf(g.id);
    if (place === undefined || !tab) continue;
    target[place] = tab;
  }
  for (const [i, t] of target.entries()) {
    if (tabs[i]?.id === t.id) continue;
    const from = tabs.findIndex((x) => x.id === t.id);
    tabs.splice(from, 1);
    tabs.splice(i, 0, t);
    ops.push({ type: 'moveTab', id: t.id, to: i });
  }
  for (const [n, place] of places.entries()) {
    const tab = target[place];
    const group = groups[n];
    if (tab && (tab.group?.id ?? null) !== (group?.id ?? null))
      ops.push({ type: 'setTabGroup', id: tab.id, group: group ?? null });
  }
  return ops;
}

/** A tab as a list of records gives it: what `bookOpsBetween` compares. */
export type TabState = Tab;

/**
 * The book operations that make the tabs `before` into `after` (both in order): tabs removed,
 * groups renamed, names, colours, hidden state and groups set, tabs added and moved.
 */
export function bookOpsBetween(before: readonly Tab[], after: readonly Tab[]): BookOp[] {
  const ops: BookOp[] = [];
  const kept = new Set(after.map((t) => t.id));
  const was = new Map(before.map((t) => [t.id, t]));
  for (const t of before) if (!kept.has(t.id)) ops.push({ type: 'removeTab', id: t.id });
  const list = before.map((t) => t.id).filter((id) => kept.has(id));
  const groupNames = new Map<string, string>();
  for (const t of before) if (t.group) groupNames.set(t.group.id, t.group.name);
  const renamed = new Set<string>();
  for (const t of after) {
    const g = t.group;
    if (!g || renamed.has(g.id)) continue;
    const name = groupNames.get(g.id);
    if (name !== undefined && name !== g.name) {
      ops.push({ type: 'renameGroup', id: g.id, name: g.name });
      renamed.add(g.id);
    }
  }
  for (const t of after) {
    const old = was.get(t.id);
    if (!old) continue;
    if (old.name !== t.name) ops.push({ type: 'renameTab', id: t.id, name: t.name });
    if ((old.color ?? null) !== (t.color ?? null))
      ops.push({ type: 'setTabColor', id: t.id, color: t.color ?? null });
    if (!!old.hidden !== !!t.hidden)
      ops.push({ type: 'setTabHidden', id: t.id, hidden: !!t.hidden });
    if ((old.group?.id ?? null) !== (t.group?.id ?? null))
      ops.push({ type: 'setTabGroup', id: t.id, group: t.group ?? null });
  }
  for (const [i, t] of after.entries()) {
    if (!was.has(t.id)) {
      ops.push({ type: 'addTab', tab: t, at: i });
      list.splice(i, 0, t.id);
    } else if (list[i] !== t.id) {
      list.splice(list.indexOf(t.id), 1);
      list.splice(i, 0, t.id);
      ops.push({ type: 'moveTab', id: t.id, to: i });
    }
  }
  return ops;
}

/** The parts of a change for one engine. */
const partsFor = (change: Change, kind: Part['kind']) =>
  change.parts.filter((p) => p.kind === kind);

/** Picture or canvas asset IDs named by changes whose bytes this page does not have yet. */
const missingPictures = (accepted: readonly Accepted[]) =>
  collectAcceptedAssets(accepted).filter((asset) => assetBytes(asset) === undefined);

/** The session a copy is given: others' changes come once the pictures and canvas assets they
 * name are loaded, as an operation naming an asset without its bytes is refused
 * (CHANGE-ASSET-001, CHANGE-ASSET-003). */
function withPictures(
  session: LocalSession,
  book: string,
  hasPending: () => boolean,
): WorkbookSession {
  let chain = Promise.resolve();
  const ready = async (accepted: readonly Accepted[]) => {
    const missing = missingPictures(accepted);
    if (missing.length) await loadPictureAssetIds(book, missing);
  };
  return {
    id: session.id,
    assets: session.assets,
    open: () => session.open(),
    content: (of) => session.content(of),
    async commit(revision, changes, notes) {
      const result = await session.commit(revision, changes, notes);
      if ('behind' in result) {
        await Promise.all([ready(result.behind), awaitPluginsReady()]);
      }
      return result;
    },
    async changesAfter(revision) {
      const after = await session.changesAfter(revision);
      if (after) await ready(after);
      // A catch-up moves own changes past these: a hosted build's move needs its plugins.
      if (after?.length && hasPending()) await awaitPluginsReady();
      return after;
    },
    accepted: (ids) => session.accepted(ids),
    follow: (listener) =>
      session.follow((accepted) => {
        chain = chain
          .then(async () => {
            await ready(accepted);
            if (hasPending()) await awaitPluginsReady();
          })
          .then(
            () => listener(accepted),
            () => listener(accepted),
          );
      }),
    fold: (revision, contents) => session.fold(revision, contents),
    [Symbol.asyncDispose]: () => session[Symbol.asyncDispose](),
  };
}

export type LoadedGrids = {
  model: Workbook;
  id: string;
  versions: SheetVersion[];
  history: HistoryEntry[];
  fromBinary: boolean;
};

/** A document, canvas, HTML, or slides tab's engine the copy keeps, brought to the copy's revision. */
export type OpenedTab<E> = {
  engine: E;
  /** The tab's history as its checkpoint keeps it. */
  history: HistoryEntry[];
  /** Historical versions (slides tabs), newest first. */
  versions: SheetVersion[];
  /** Whether hydrated from a binary checkpoint (clean dirty flags). */
  fromBinary: boolean;
  /** Latest log revision that touched this tab's content (for revision-keyed undo stash). */
  contentRevision: number;
  /** How many changes were applied after the checkpoint: when any, the checkpoint is behind. */
  applied: number;
  /** The history entries of the changes applied after the checkpoint, oldest first. */
  entries: HistoryEntry[];
  /** A canvas, HTML, or slides tab's assets and their bytes' IDs in the asset store. */
  assets: CanvasAsset[];
  /** Lets go of the engine: the copy applies no more changes to it. */
  close(): void;
};

/**
 * Ensures every asset of a canvas has its bytes in `session.assets`, returning the `{ id, asset }`
 * mapping without serializing the canvas to JSON.
 */
export async function canvasAssets(
  session: WorkbookSession,
  canvas: Canvas,
  known: Map<string, string>,
): Promise<CanvasAsset[]> {
  const read = canvas.assets().map(({ id }) => {
    const asset = known.get(id);
    return asset ? { id, asset } : { id, bytes: canvas.assetBytes(id) };
  });
  const assets: CanvasAsset[] = [];
  for (const entry of read) {
    const asset = 'asset' in entry ? entry.asset : await session.assets.put(entry.bytes);
    known.set(entry.id, asset);
    assets.push({ id: entry.id, asset });
  }
  return assets;
}

/**
 * Ensures every asset of a slides deck has its bytes in `session.assets`, returning the
 * `{ id, asset }` mapping without serializing the deck to JSON.
 */
export async function slidesAssets(
  session: WorkbookSession,
  deck: Deck,
  known: Map<string, string>,
): Promise<CanvasAsset[]> {
  const read = deck.assets().map(({ id }) => {
    const asset = known.get(id);
    return asset ? { id, asset } : { id, bytes: deck.assetBytes(id) };
  });
  const assets: CanvasAsset[] = [];
  for (const entry of read) {
    if ('asset' in entry) {
      assets.push({ id: entry.id, asset: entry.asset });
      continue;
    }
    if (!entry.bytes) continue;
    const asset = await session.assets.put(entry.bytes);
    known.set(entry.id, asset);
    assets.push({ id: entry.id, asset });
  }
  return assets;
}

/**
 * A canvas's content as JSON without asset bytes, plus its asset mappings.
 */
export async function canvasContent(
  session: WorkbookSession,
  canvas: Canvas,
  known: Map<string, string>,
): Promise<{ json: string; assets: CanvasAsset[] }> {
  const json = canvas.toJson({ assetData: false });
  const assets = await canvasAssets(session, canvas, known);
  return { json, assets };
}

/**
 * A deck's content as JSON without asset bytes, plus its asset mappings.
 */
export async function slidesContent(
  session: WorkbookSession,
  deck: Deck,
  known: Map<string, string>,
): Promise<{ json: string; assets: CanvasAsset[] }> {
  const json = deck.toJson({ assetData: false });
  const assets = await slidesAssets(session, deck, known);
  return { json, assets };
}

/**
 * Canvas operations as a change carries them: an asset's bytes are named by their asset ID, the
 * page given them first (CHANGE-ASSET-003). `known` learns which asset each added asset's bytes
 * are.
 */
export function loggedOps(ops: readonly CanvasOp[], known?: Map<string, string>): CanvasOp[] {
  return ops.map((op) => {
    if ((op.type !== 'addAsset' && op.type !== 'refreshLink') || !(op.bytes instanceof Uint8Array))
      return op;
    const asset = addAsset(op.bytes);
    const fields = op as { id?: unknown; cached?: { asset?: unknown } };
    const id = op.type === 'addAsset' ? fields.id : fields.cached?.asset;
    if (typeof id === 'string') known?.set(id, asset);
    // The engine reads `{ asset }` as the bytes of that asset, from the page's assets.
    return { ...op, bytes: { asset } as unknown as Uint8Array };
  });
}

/** Tabs a copy opened for changes made without their editor (`OpenWorkbook.borrow`). */
export type Borrowed = {
  /** A borrowed canvas or HTML tab's engine, to apply a change to and `record` it. */
  canvas(tab: string): Canvas | undefined;
  /** What an own change made on them shows in their history. */
  note(note: CommitNote | undefined): void;
  /** Commits, folds their content and lets them go. */
  release(): Promise<void>;
};

/** The parts' tabs that are documents, canvases, HTML or slides tabs. */
const tabsOf = (change: Change) =>
  new Set(
    change.parts.flatMap((p) =>
      p.kind === 'document' || p.kind === 'canvas' || p.kind === 'slides' ? [p.tab] : [],
    ),
  );

/** The assets a part for a tab adds (CHANGE-ASSET-003). */
const partAssets = (part: Part, tab: string): CanvasAsset[] =>
  (part.kind === 'canvas' || part.kind === 'slides') && part.tab === tab
    ? addedAssets(part.ops as (CanvasOp | SlidesOp)[])
    : [];

/** Why an own change moved past others' was let go: nothing was left of it (CHANGE-LOG-003). */
export const GONE = Symbol('gone');

export type WorkbookEvents = {
  /** Others' changes were applied (CHANGE-LOG-004). */
  changed?(applied: Accepted[]): void;
  /** An own change no longer applies and was dropped (CHANGE-LOG-003). `error` is `GONE`
   * when it was moved past others' and nothing was left of it: nothing needs saying. */
  dropped?(change: Change, error: unknown): void;
  /** An own change was applied again over others': its reverse is now this. */
  reversed?(change: Change, reverse: Change): void;
  /** Every own change is accepted, or one started waiting (CHANGE-LOG-007). */
  saved?(saved: boolean): void;
  /** A commit failed: the change waits for the next. */
  failed?(): void;
  /** A tab structure function changed sheet tabs or the grids: the change's reverse, for the
   * sheet editor's undo. */
  tabs?(reverse: Change): void;
};

/** Consecutive typing window (ms) batched into one upstream DO commit RPC. */
const UPSTREAM_BATCH_MS = 150;
/** Max continuous typing burst (ms) before flushing upstream even without a pause. */
const UPSTREAM_BATCH_MAX_MS = 500;

/** Live open workbooks in this page, used to evict unreferenced page assets on close. */
const liveWorkbooks = new Set<OpenWorkbook>();

/** One open workbook of this page: its book, grids and copy. */
export class OpenWorkbook {
  readonly id: string;
  readonly session: LocalSession;
  readonly book: Book;
  readonly copy: WorkbookCopy;
  #grids: Workbook | undefined;
  #detached: Workbook | undefined;
  #loading: Promise<LoadedGrids | undefined> | undefined;
  #listeners = new Set<WorkbookEvents>();
  /** The localStorage key each own change not yet accepted is kept under. */
  #kept = new Map<string, string | undefined>();
  #committing: Promise<void> | undefined;
  #commitTimer: ReturnType<typeof setTimeout> | undefined;
  #burstStart: number | undefined;
  #stopFlushEvents: (() => void) | undefined;
  /** The document, canvas and HTML tabs' engines this page has open, by tab. */
  #documents = new Map<string, DocumentEngine>();
  #docModels = new Map<string, Document>();
  #canvases = new Map<string, CanvasEngine>();
  #slides = new Map<string, SlidesEngine>();
  failed = false;

  private constructor(id: string, session: LocalSession, book: Book, revision: number) {
    this.id = id;
    this.session = session;
    this.book = book;
    liveWorkbooks.add(this);
    if (typeof window !== 'undefined' && typeof document !== 'undefined') {
      const flushIfPending = () => {
        if (this.#commitTimer !== undefined) void this.flush().catch(() => undefined);
      };
      const onVisibility = () => {
        if (document.visibilityState === 'hidden') flushIfPending();
      };
      window.addEventListener('blur', flushIfPending);
      window.addEventListener('pagehide', flushIfPending);
      document.addEventListener('visibilitychange', onVisibility);
      this.#stopFlushEvents = () => {
        window.removeEventListener('blur', flushIfPending);
        window.removeEventListener('pagehide', flushIfPending);
        document.removeEventListener('visibilitychange', onVisibility);
      };
    }
    const holder: ChangeHolder = {
      book,
      document: (tab) => this.#documents.get(tab),
      canvas: (tab) => this.#canvases.get(tab),
      slides: (tab) => this.#slides.get(tab),
      sheets: () => {
        const grids = this.#grids;
        if (!grids) return undefined;
        return {
          apply: (ops, clock, change, accepted) => {
            if (!accepted) return grids.apply(ops, clock, change);
            const own = grids.swapAccess(Access.accepted());
            try {
              return grids.apply(ops, clock, change);
            } finally {
              grids.swapAccess(own).free();
            }
          },
          applyAccepted: (changes) => {
            const own = grids.swapAccess(Access.accepted());
            try {
              grids.applyAccepted(changes);
            } finally {
              grids.swapAccess(own).free();
            }
          },
          lastChange: () => grids.lastChange(),
          setLastChange: (last) => grids.setLastChange(last),
          sheets: () => grids.sheets(),
          toJsonWithAssets: () => grids.toJsonWithAssets(),
          checkpointPacked: () => grids.checkpointPacked(),
        };
      },
    };
    const each = <K extends keyof WorkbookEvents>(
      name: K,
      ...args: Parameters<NonNullable<WorkbookEvents[K]>>
    ) => {
      for (const listener of this.#listeners)
        (listener[name] as ((...a: typeof args) => void) | undefined)?.(...args);
    };
    this.copy = new WorkbookCopy(
      withPictures(session, id, () => !this.copy.saved),
      holder,
      revision,
      {
        changed: (applied) => each('changed', applied),
        dropped: (change, error) => {
          forget(this.#kept.get(change.id));
          this.#kept.delete(change.id);
          each('dropped', change, error);
        },
        gone: (change) => {
          forget(this.#kept.get(change.id));
          this.#kept.delete(change.id);
          each('dropped', change, GONE);
        },
        // A hosted build moves own changes past others' (CHANGE-LOG-003).
        ...((plugins().move || plugins().ready) && {
          move: (h, own, past) => {
            const fn = plugins().move;
            if (!fn) throw new Error('move unavailable');
            return fn(h, own, past);
          },
        }),
        reversed: (change, reverse) => each('reversed', change, reverse),
        saved: (saved) => each('saved', saved),
        accepted: (changes) => {
          for (const change of changes) {
            forget(this.#kept.get(change.id));
            this.#kept.delete(change.id);
          }
        },
        // The changes after this page's revision were folded away: it opens the workbook again.
        reopen: () => globalThis.location?.reload(),
      },
    );
  }

  static async open(id: string): Promise<OpenWorkbook> {
    const session = new LocalSession(id);
    const opened = await session.open();
    const book = Book.from(opened.book);
    for (const accepted of opened.changes)
      for (const part of accepted.change.parts) if (part.kind === 'book') book.apply(part.ops);
    return new OpenWorkbook(id, session, book, opened.revision);
  }

  subscribe(events: WorkbookEvents): () => void {
    this.#listeners.add(events);
    return () => this.#listeners.delete(events);
  }

  /** The grids, when loaded. */
  get grids(): Workbook | undefined {
    return this.#grids;
  }

  /** The envelope of a new change made now: a new ID, this device's person, the time with the
   * workbook timezone's offset (CHANGE-SAME-001). */
  envelope(): Envelope {
    const unixMs = Date.now();
    const time: Time = {
      unixMs,
      utcOffsetMinutes: offsetMinutes(this.book.value.timezone, unixMs),
    };
    return { id: crypto.randomUUID(), author: author(), time };
  }

  /** Applies the parts as one change and commits it; returns its reverse. Refused, throws and
   * nothing changes. */
  edit(parts: Part[], note?: CommitNote): Change {
    forgetAdded();
    const change: Change = { ...this.envelope(), parts };
    const reverse = this.copy.edit(change, note);
    this.#kept.set(change.id, keep(this.id, { change, note }));
    this.#commit(parts.some((p) => p.kind === 'book'));
    return reverse;
  }

  /** Commits a change whose parts the caller already applied (the sheet editor's). */
  record(change: Change, reverse: Change, before: string | undefined, note?: CommitNote): void {
    forgetAdded();
    this.copy.record(change, reverse, before, note);
    this.#kept.set(change.id, keep(this.id, { change, note }));
    this.#commit(change.parts.some((p) => p.kind === 'book'));
  }

  /** Tells the sheet editor of a tab structure change's reverse, for its undo. */
  tabsChanged(reverse: Change): void {
    for (const listener of this.#listeners) listener.tabs?.(reverse);
  }

  #commit(immediate = false): void {
    if (immediate || !this.session.hasUpstream) {
      if (this.#commitTimer !== undefined) {
        clearTimeout(this.#commitTimer);
        this.#commitTimer = undefined;
      }
      this.#burstStart = undefined;
      queueMicrotask(() => void this.flush().catch(() => undefined));
      return;
    }
    const now = Date.now();
    this.#burstStart ??= now;
    if (this.#commitTimer !== undefined) {
      clearTimeout(this.#commitTimer);
      this.#commitTimer = undefined;
    }
    const elapsed = now - this.#burstStart;
    if (elapsed >= UPSTREAM_BATCH_MAX_MS) {
      this.#burstStart = undefined;
      queueMicrotask(() => void this.flush().catch(() => undefined));
      return;
    }
    const delay = Math.min(UPSTREAM_BATCH_MS, UPSTREAM_BATCH_MAX_MS - elapsed);
    this.#commitTimer = setTimeout(() => {
      this.#commitTimer = undefined;
      this.#burstStart = undefined;
      void this.flush().catch(() => undefined);
    }, delay);
  }

  /** Commits every own change, until each is accepted or dropped. */
  flush(): Promise<void> {
    if (this.#commitTimer !== undefined) {
      clearTimeout(this.#commitTimer);
      this.#commitTimer = undefined;
    }
    this.#burstStart = undefined;
    this.#committing ??= this.copy
      .flush()
      .then(
        () => {
          this.failed = false;
        },
        (error: unknown) => {
          this.failed = true;
          for (const listener of this.#listeners) listener.failed?.();
          throw error;
        },
      )
      .finally(() => {
        this.#committing = undefined;
      });
    return this.#committing;
  }

  /**
   * Opens a tab's engine from its binary checkpoint (or JSON fallback) and applies any log changes
   * after it up to this copy's revision; then registers it with the copy.
   */
  async #open<E>(
    tab: string,
    make: (cp: StoredCheckpoint) => E | Promise<E>,
    holder: (engine: E) => Pick<ChangeHolder, 'document' | 'canvas' | 'slides'>,
    free: (engine: E) => void,
    register: (engine: E, opened: Omit<OpenedTab<E>, 'close' | 'engine'>) => void,
    options: { versions?: boolean } = {},
  ): Promise<boolean> {
    const cp = await this.session.checkpoint(tab, options);
    if (!cp) return false;
    const assets = [...(cp.assets ?? [])];
    const engine = await make(cp);
    const entries: HistoryEntry[] = [];
    let applied = 0;
    let contentRevision = cp.revision;
    const only = { only: (e: string) => e === tab, accepted: true };
    const scratch: ChangeHolder = { book: this.book, sheets: () => undefined, ...holder(engine) };
    let at = cp.revision;
    try {
      for (;;) {
        if (at >= this.copy.revision) break;
        const after = await this.copy.session.changesAfter(at);
        if (!after) throw new Error('The workbook changed too much to follow: open it again.');
        const upTo = after.filter((a) => a.revision <= this.copy.revision);
        if (!upTo.length) break;
        for (const { revision: rev, change, history } of upTo) {
          if (!change.parts.some((p) => partOf(p) === tab)) continue;
          applyChange(change, scratch, only);
          applied++;
          contentRevision = rev;
          for (const h of history ?? [])
            if (h.tab === tab) entries.push(...(h.entries as HistoryEntry[]));
          for (const part of change.parts) assets.push(...partAssets(part, tab));
        }
        at = upTo.at(-1)?.revision ?? at;
      }
      for (const change of this.copy.pending) {
        if (!change.parts.some((p) => partOf(p) === tab)) continue;
        applyChange(change, scratch, { only: (e) => e === tab });
        for (const part of change.parts) assets.push(...partAssets(part, tab));
      }
    } catch (error) {
      free(engine);
      throw error;
    }
    register(engine, {
      history: cp.history,
      versions: cp.versions ?? [],
      fromBinary: Boolean(cp.manifest),
      contentRevision,
      entries,
      assets,
      applied,
    });
    return true;
  }

  /**
   * A document tab's engine at this copy's revision, hydrated directly from binary checkpoint
   * when available (or JSON fallback).
   */
  async openDocument(
    tab: string,
    attach: (model: Document) => DocumentEngine = (model) => model,
  ): Promise<OpenedTab<Document> | undefined> {
    await loadDocs();
    let opened: OpenedTab<Document> | undefined;
    let initialJson: string | undefined;
    await this.#open(
      tab,
      async (cp) => {
        if (cp.manifest) {
          if (cp.assetIds?.length) await loadPictureAssetIds(this.id, cp.assetIds);
          return Document.fromCheckpoint(cp.manifest, cp.chunks ?? new Map());
        }
        const json = cp.json ?? '';
        initialJson = json;
        await loadPictureAssets(this.id, json);
        return Document.fromJson(json);
      },
      (model) => ({ document: (t) => (t === tab ? model : undefined), canvas: () => undefined }),
      (model) => model.free(),
      (engine, read) => {
        const hasPending = this.copy.pending.some((c) => c.parts.some((p) => partOf(p) === tab));
        engine.openEditorView(
          read.applied === 0 && !hasPending && initialJson !== undefined ? initialJson : undefined,
        );
        const applied = attach(engine);
        this.#documents.set(tab, applied);
        this.#docModels.set(tab, engine);
        opened = {
          engine,
          ...read,
          close: () => {
            if (this.#documents.get(tab) === applied) this.#documents.delete(tab);
            if (this.#docModels.get(tab) === engine) this.#docModels.delete(tab);
          },
        };
      },
    );
    return opened;
  }

  /**
   * As `openDocument`, for a canvas or HTML tab; hydrated directly from binary checkpoint when
   * available, with asset bytes restored from `ASSETS`.
   */
  async openCanvas(
    tab: string,
    attach: (canvas: Canvas) => CanvasEngine = (canvas) => canvas,
    { loading = false }: { loading?: boolean } = {},
  ): Promise<OpenedTab<Canvas> | undefined> {
    await loadCanvas();
    let opened: OpenedTab<Canvas> | undefined;
    await this.#open(
      tab,
      (cp) => hydrateCanvas(this.id, tab, cp, { loading }),
      (canvas) => ({ document: () => undefined, canvas: (t) => (t === tab ? canvas : undefined) }),
      (canvas) => canvas.free(),
      (engine, read) => {
        const applied = attach(engine);
        this.#canvases.set(tab, applied);
        opened = {
          engine,
          ...read,
          close: () => {
            if (this.#canvases.get(tab) === applied) this.#canvases.delete(tab);
          },
        };
      },
    );
    return opened;
  }

  /** As `openDocument`, for a slides tab; reads versions in the same IDB transaction. */
  async openSlides(
    tab: string,
    attach: (deck: Deck) => SlidesEngine = slidesEngine,
  ): Promise<OpenedTab<Deck> | undefined> {
    await loadSlides();
    let opened: OpenedTab<Deck> | undefined;
    await this.#open(
      tab,
      async (cp) => {
        if (cp.manifest) {
          if (cp.assets?.length) {
            await loadPictureAssetIds(
              this.id,
              cp.assets.map((a) => a.asset),
            );
          }
          return Deck.fromCheckpoint(cp.manifest, cp.chunks ?? new Map());
        }
        return Deck.fromJson(
          cp.json ?? '',
          await readCanvasAssets({ id: tab, book: this.id, assets: cp.assets ?? [] }),
        );
      },
      (deck) => ({
        document: () => undefined,
        canvas: () => undefined,
        slides: (t) => (t === tab ? slidesEngine(deck) : undefined),
      }),
      (deck) => deck.free(),
      (engine, read) => {
        const applied = attach(engine);
        this.#slides.set(tab, applied);
        opened = {
          engine,
          ...read,
          close: () => {
            if (this.#slides.get(tab) === applied) this.#slides.delete(tab);
          },
        };
      },
      { versions: true },
    );
    return opened;
  }

  /**
   * Opens the document, canvas and HTML tabs no page part has open here, for changes to them
   * made without their editor (a kept change, a library's update). The answer lets them go:
   * once their changes are accepted, their content is folded (CHANGE-LOG-006).
   */
  async borrow(tabs: Iterable<string>): Promise<Borrowed> {
    const borrowed: {
      tab: string;
      engine: Document | Canvas | Deck;
      opened: OpenedTab<Document> | OpenedTab<Canvas> | OpenedTab<Deck>;
      known: Map<string, string>;
    }[] = [];
    const entries = new Map<string, HistoryEntry[]>();
    const follow = this.subscribe({
      changed: (applied) => {
        for (const a of applied)
          for (const h of a.history ?? [])
            entries.get(h.tab)?.push(...(h.entries as HistoryEntry[]));
      },
    });
    const letGo = async () => {
      follow();
      try {
        await this.flush();
        for (const { tab, engine, opened, known } of borrowed) {
          // An editor that opened the tab since folds it itself.
          if (
            this.#documents.get(tab) !== engine &&
            this.#canvases.get(tab) !== engine &&
            this.#slides.get(tab) !== engine
          )
            continue;
          // The content is read with no wait after the revision: it is the content at it.
          if (!this.copy.saved) return;
          const revision = this.copy.revision;
          if (engine instanceof Canvas) {
            const delta = opened.fromBinary ? engine.checkpointDirty() : engine.checkpointFull();
            const assets = await canvasAssets(this.session, engine, known);
            await this.session.foldTabCheckpoint(revision, tab, 'canvas', delta, { assets });
          } else if (engine instanceof Deck) {
            const delta = opened.fromBinary ? engine.checkpointDirty() : engine.checkpointFull();
            const assets = await slidesAssets(this.session, engine, known);
            await this.session.foldTabCheckpoint(revision, tab, 'slides', delta, { assets });
          } else {
            const history = [...opened.entries, ...(entries.get(tab) ?? [])].reduce(
              withEdit,
              opened.history,
            );
            const delta = opened.fromBinary ? engine.checkpointDirty() : engine.checkpointFull();
            await this.session.foldTabCheckpoint(revision, tab, 'document', delta, {
              history,
              assetIds: engine.assetIds(),
            });
          }
        }
      } finally {
        for (const { engine, opened } of borrowed) {
          opened.close();
          engine.free();
        }
      }
    };
    try {
      for (const tab of tabs) {
        if (this.copy.has(tab)) continue;
        const kind = this.book.value.tabs.find((t) => t.id === tab)?.kind;
        const opened =
          kind === 'document'
            ? await this.openDocument(tab)
            : kind === 'canvas' || kind === 'html'
              ? await this.openCanvas(tab)
              : kind === 'slides'
                ? await this.openSlides(tab)
                : undefined;
        if (!opened) continue;
        const known = new Map(opened.assets.map((a) => [a.id, a.asset]));
        entries.set(tab, []);
        borrowed.push({ tab, engine: opened.engine, opened, known });
      }
    } catch (error) {
      await letGo().catch(() => undefined);
      throw error;
    }
    return {
      canvas: (tab) => {
        const engine = borrowed.find((b) => b.tab === tab)?.engine;
        return engine instanceof Canvas ? engine : undefined;
      },
      // An own change's history entries, which the copy is not told of.
      note: (note) => {
        for (const h of note?.history ?? [])
          entries.get(h.tab)?.push(...(h.entries as HistoryEntry[]));
      },
      release: letGo,
    };
  }

  /** The grids, opened from their content and brought to this copy's revision. */
  loadGrids(): Promise<LoadedGrids | undefined> {
    this.#loading ??= this.#load().then((loaded) => {
      if (!loaded) this.#loading = undefined;
      return loaded;
    });
    return this.#loading;
  }

  async #load(): Promise<LoadedGrids | undefined> {
    const [cp] = await Promise.all([
      this.session.checkpoint('sheets', { versions: true }),
      loadSheets(),
    ]);
    if (!cp) return undefined;
    let model: Workbook;
    if (cp.manifest) {
      if (cp.assetIds?.length) await loadPictureAssetIds(this.id, cp.assetIds);
      model = Workbook.fromCheckpoint(cp.manifest, cp.chunks ?? new Map());
    } else {
      const json = cp.json ?? '';
      await loadPictureAssets(this.id, json);
      model = Workbook.fromJson(json);
    }
    const history: HistoryEntry[] = [];
    let at = cp.revision;
    try {
      while (at < this.copy.revision) {
        const after = await this.session.changesAfter(at);
        if (!after) throw new Error('The workbook changed too much to follow: open it again.');
        const missing = missingPictures(after);
        if (missing.length) await loadPictureAssetIds(this.id, missing);
        const upTo = after.filter((a) => a.revision <= this.copy.revision);
        if (!upTo.length) break;
        applySheets(model, upTo);
        for (const a of upTo)
          for (const h of a.history ?? [])
            if (h.tab === 'sheets') history.push(...(h.entries as HistoryEntry[]));
        at = upTo.at(-1)?.revision ?? at;
      }
    } catch (error) {
      model.free();
      throw error;
    }
    // Set with no wait after the last check: no change comes between.
    this.#grids = model;
    this.#heal(model);
    return {
      model,
      id: cp.id,
      versions: cp.versions ?? [],
      history: [...history.toReversed(), ...cp.history].slice(0, 100),
      fromBinary: Boolean(cp.manifest),
    };
  }

  /** A workbook saved before the log may have sheet tabs that differ from its grids: the book
   * is brought to the grids (CHANGE-LOG-009). */
  #heal(model: Workbook): void {
    try {
      this.book.checkGrids(gridSheets(model));
    } catch {
      try {
        const ops = bookOpsForGrids(this.book.value, model.sheets());
        if (ops.length) this.edit([{ kind: 'book', ops }]);
      } catch {
        // Left as it is: a change to its sheet tabs will say what is wrong.
      }
    }
  }

  /** Gives up the grids: the workbook has no sheet tab any more. */
  dropGrids(): void {
    const grids = this.#grids ?? this.#detached;
    this.#grids = undefined;
    this.#detached = undefined;
    this.#loading = undefined;
    grids?.free();
  }

  /** Lets the copy go on without the grids for a change that removes the last sheet tab;
   * refused, the grids stay. */
  withoutGrids<T>(run: () => T): T {
    const grids = this.#grids;
    this.#grids = undefined;
    try {
      const result = run();
      // Kept until the page lets them go (`dropGrids`): it may still be drawing them.
      this.#detached = grids;
      this.#loading = undefined;
      return result;
    } catch (error) {
      this.#grids = grids;
      throw error;
    }
  }

  /**
   * Commits the changes pages closed before committing left for this workbook (CHANGE-LOG-011),
   * those of pages no longer open. Each is applied on top, as an own change; one that no longer
   * applies, or one already accepted, is let go.
   */
  async recover(): Promise<void> {
    const kept = keptByOthers(this.id);
    if (!kept.length) return;
    const locks = globalThis.navigator?.locks;
    if (!locks) return;
    await locks.request('usual-office-recover/' + this.id, async () => {
      const held = new Set(((await locks.query()).held ?? []).map((l) => l.name));
      const left = keptByOthers(this.id).filter(([, page]) => !held.has(pageLock(page)));
      const changes = left.flatMap(([key]) => {
        try {
          const data = localStorage.getItem(key);
          const value = data ? (JSON.parse(data) as Kept) : undefined;
          return value?.change?.id ? [{ key, ...value }] : [];
        } catch {
          return [];
        }
      });
      if (!changes.length) return;
      const done = await this.session.accepted(changes.map((c) => c.change.id));
      const open = changes.filter(
        ({ change }) => !done.has(change.id) && (this.#grids || !partsFor(change, 'sheets').length),
      );
      // Their document, canvas and HTML tabs, opened for them if no editor here has them open.
      const borrowed = await this.borrow(
        new Set(open.flatMap(({ change }) => [...tabsOf(change)])),
      );
      try {
        await loadPictureAssets(this.id, JSON.stringify(open.map((c) => c.change)));
        for (const { key, change, note } of changes) {
          if (open.some((c) => c.key === key)) {
            try {
              this.copy.edit(change, note);
              this.#kept.set(change.id, keep(this.id, { change, note }));
              borrowed.note(note);
            } catch {
              // It no longer applies: an edit in another tab replaced it.
            }
          } else if (!done.has(change.id)) continue;
          forget(key);
        }
      } finally {
        await borrowed.release();
      }
    });
  }

  /** Asset IDs still referenced by this workbook's open engines or pending changes. */
  #activeAssetIds(into: Set<string>): void {
    if (this.#grids) {
      for (const id of this.#grids.assetIds()) into.add(id);
    }
    for (const doc of this.#docModels.values()) {
      for (const id of doc.assetIds()) into.add(id);
    }
    if (this.copy.pending.length > 0) {
      for (const id of collectChangeAssets(this.copy.pending)) into.add(id);
    }
  }

  async [Symbol.asyncDispose](): Promise<void> {
    if (this.#commitTimer !== undefined) {
      clearTimeout(this.#commitTimer);
      this.#commitTimer = undefined;
    }
    this.#burstStart = undefined;
    this.#stopFlushEvents?.();
    this.#stopFlushEvents = undefined;
    liveWorkbooks.delete(this);
    this.copy[Symbol.dispose]();
    await this.session[Symbol.asyncDispose]();
    this.dropGrids();
    this.#documents.clear();
    this.#docModels.clear();
    this.#canvases.clear();
    this.#slides.clear();
    try {
      if (liveWorkbooks.size === 0) {
        clearPageAssets();
        revokeImageUrls();
      } else {
        const keepIds = new Set<string>();
        for (const wb of liveWorkbooks) wb.#activeAssetIds(keepIds);
        evictPageAssets([...keepIds]);
        revokeImageUrls(keepIds);
      }
    } catch {
      // WASM may not be initialized in pure-JS unit tests.
    }
  }
}

const opened = new Map<string, { workbook: Promise<OpenWorkbook>; users: number }>();

/** The page's open copy of a workbook, opened if it is not: give it back with `release`. */
export function acquire(book: string): Promise<OpenWorkbook> {
  let entry = opened.get(book);
  if (!entry) {
    const workbook = OpenWorkbook.open(book);
    entry = { workbook, users: 0 };
    opened.set(book, entry);
    workbook.catch(() => {
      if (opened.get(book) === entry) opened.delete(book);
    });
  }
  entry.users++;
  return entry.workbook;
}

/** Gives back a copy `acquire` gave: the last user's release commits what is left and closes
 * it. `fold`: what to do before it closes, once its changes are accepted. */
export async function release(book: string, fold?: () => Promise<void>): Promise<void> {
  const entry = opened.get(book);
  if (!entry) return;
  if (--entry.users > 0) return;
  opened.delete(book);
  const workbook = await entry.workbook.catch(() => undefined);
  if (!workbook) return;
  try {
    await workbook.flush();
    await fold?.();
  } finally {
    await workbook[Symbol.asyncDispose]();
  }
}

/** Runs `use` with the page's copy of the workbook, opened for it if the page has none. */
export async function withWorkbook<T>(
  book: string,
  use: (workbook: OpenWorkbook) => T | Promise<T>,
): Promise<T> {
  const workbook = await acquire(book);
  try {
    return await use(workbook);
  } finally {
    void release(book).catch(() => undefined);
  }
}
