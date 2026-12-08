// One open copy of a workbook per page (spec/changes "The log", decision 0038): its book, the
// grids once loaded, and the `WorkbookCopy` that commits this page's changes to the workbook's
// log and applies the changes other pages commit. The tab structure functions of storage.ts and
// the sheet editor both change the workbook through it.

import { assetBytes, namedAssets } from '@usual-office/core';
import type { Accepted, CommitNote, WorkbookSession } from '@usual-office/core/backend';
import {
  applyChange,
  Book,
  type BookOp,
  type BookValue,
  type Change,
  type ChangeHolder,
  type Part,
  type Tab,
  type Time,
} from '@usual-office/core/book';
import { WorkbookCopy } from '@usual-office/core/copy';
import { Access, Workbook } from '@usual-office/core/sheets';

import { currentAuthor } from '../editor/comments/author.ts';
import { loadPictureAssets, type HistoryEntry, type StoredDocument } from '../storage.ts';
import { applySheets, LocalSession } from './local.ts';

/** The workbook timezone's offset from UTC at an instant, in minutes (CHANGE-SAME-001). */
export function offsetMinutes(timeZone: string, ms: number): number {
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      second: 'numeric',
    }).formatToParts(ms);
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
function author(): Change['author'] {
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
// workbook commits them (CHANGE-LOG-007). Each page holds a lock while it lives, so the changes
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

/** Whether a change names a picture whose bytes this page does not have yet. */
const needsPictures = (accepted: readonly Accepted[]) =>
  accepted.some((a) =>
    namedAssets(JSON.stringify(a.change)).some((asset) => assetBytes(asset) === undefined),
  );

/** The session a copy is given: others' changes come once the pictures they name are loaded,
 * as an operation naming a picture without its bytes is refused (CHANGE-ASSET-001). */
function withPictures(session: LocalSession, book: string): WorkbookSession {
  let chain = Promise.resolve();
  const ready = async (accepted: readonly Accepted[]) => {
    if (needsPictures(accepted)) await loadPictureAssets(book);
  };
  return {
    id: session.id,
    assets: session.assets,
    open: () => session.open(),
    content: (of) => session.content(of),
    async commit(revision, changes, notes) {
      const result = await session.commit(revision, changes, notes);
      if ('behind' in result) await ready(result.behind);
      return result;
    },
    async changesAfter(revision) {
      const after = await session.changesAfter(revision);
      if (after) await ready(after);
      return after;
    },
    accepted: (ids) => session.accepted(ids),
    follow: (listener) =>
      session.follow((accepted) => {
        chain = chain
          .then(() => ready([accepted]))
          .then(
            () => listener(accepted),
            () => listener(accepted),
          );
      }),
    fold: (revision, contents) => session.fold(revision, contents),
    [Symbol.asyncDispose]: () => session[Symbol.asyncDispose](),
  };
}

export type LoadedGrids = { model: Workbook; record: StoredDocument; history: HistoryEntry[] };

export type WorkbookEvents = {
  /** Others' changes were applied (CHANGE-LOG-004). */
  changed?(applied: Accepted[]): void;
  /** An own change no longer applies and was dropped (CHANGE-LOG-003). */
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
  failed = false;

  private constructor(id: string, session: LocalSession, book: Book, revision: number) {
    this.id = id;
    this.session = session;
    this.book = book;
    const holder: ChangeHolder = {
      book,
      document: () => undefined,
      canvas: () => undefined,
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
          lastChange: () => grids.lastChange(),
          setLastChange: (last) => grids.setLastChange(last),
          sheets: () => grids.sheets(),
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
    this.copy = new WorkbookCopy(withPictures(session, id), holder, revision, {
      changed: (applied) => each('changed', applied),
      dropped: (change, error) => {
        forget(this.#kept.get(change.id));
        this.#kept.delete(change.id);
        each('dropped', change, error);
      },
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
    });
  }

  static async open(id: string): Promise<OpenWorkbook> {
    const session = new LocalSession(id);
    const opened = await session.open();
    const book = Book.from(opened.book);
    for (const accepted of opened.changes)
      applyChange(
        accepted.change,
        { book, document: () => undefined, sheets: () => undefined, canvas: () => undefined },
        {
          only: (e) => e === 'book',
          accepted: true,
        },
      );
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
    const change: Change = { ...this.envelope(), parts };
    const reverse = this.copy.edit(change, note);
    this.#kept.set(change.id, keep(this.id, { change, note }));
    this.#commit();
    return reverse;
  }

  /** Commits a change whose parts the caller already applied (the sheet editor's). */
  record(change: Change, reverse: Change, before: string | undefined, note?: CommitNote): void {
    this.copy.record(change, reverse, before, note);
    this.#kept.set(change.id, keep(this.id, { change, note }));
    this.#commit();
  }

  /** Tells the sheet editor of a tab structure change's reverse, for its undo. */
  tabsChanged(reverse: Change): void {
    for (const listener of this.#listeners) listener.tabs?.(reverse);
  }

  #commit(): void {
    queueMicrotask(() => void this.flush().catch(() => undefined));
  }

  /** Commits every own change, until each is accepted or dropped. */
  flush(): Promise<void> {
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

  /** The grids, opened from their content and brought to this copy's revision. */
  loadGrids(): Promise<LoadedGrids | undefined> {
    this.#loading ??= this.#load().then((loaded) => {
      if (!loaded) this.#loading = undefined;
      return loaded;
    });
    return this.#loading;
  }

  async #load(): Promise<LoadedGrids | undefined> {
    const read = await this.session.grids();
    if (!read) return undefined;
    const model = Workbook.fromJson(read.record.content);
    const history: HistoryEntry[] = [];
    let at = read.revision;
    try {
      while (at < this.copy.revision) {
        const after = await this.session.changesAfter(at);
        if (!after) throw new Error('The workbook changed too much to follow: open it again.');
        if (needsPictures(after)) await loadPictureAssets(this.id);
        const upTo = after.filter((a) => a.revision <= this.copy.revision);
        if (!upTo.length) break;
        applySheets(model, upTo);
        for (const a of upTo.toReversed())
          for (const h of a.history ?? [])
            if (h.tab === 'sheets') history.unshift(...(h.entries as HistoryEntry[]));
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
      record: read.record,
      history: [...history.toReversed(), ...(read.record.history ?? [])].slice(0, 100),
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
   * Commits the changes pages closed before committing left for this workbook (CHANGE-LOG-007),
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
      for (const { key, change, note } of changes) {
        if (!done.has(change.id) && (this.#grids || !partsFor(change, 'sheets').length)) {
          try {
            this.copy.edit(change, note);
            this.#kept.set(change.id, keep(this.id, { change, note }));
          } catch {
            // It no longer applies: an edit in another tab replaced it.
          }
        } else if (!done.has(change.id)) continue;
        forget(key);
      }
      await this.flush();
    });
  }

  async [Symbol.asyncDispose](): Promise<void> {
    this.copy[Symbol.dispose]();
    await this.session[Symbol.asyncDispose]();
    this.dropGrids();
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

/** The page's copy of a workbook if it has one open. */
export function openCopy(book: string): Promise<OpenWorkbook> | undefined {
  return opened.get(book)?.workbook;
}
