// The workbook around an open canvas tab: its book, its tab and the workbook's tabs, for the
// parts that reach other tabs (CANVAS-COMP-029 libraries, CANVAS-LINK-010 sources). The canvas
// tab calls `useCanvasWorkbook` once; the libraries are given to the engine with
// `canvas.setLibraries` when the canvas opens and whenever another canvas tab of the workbook
// saves (it may have published).

import { Canvas, type Library, type LibraryAsset } from '@usual-office/core/canvas';
import { useEffect, useRef, useSyncExternalStore } from 'react';

import { type FileRecord, readCanvasAssets, watchSaves } from '@usual-office/session/indexeddb';
import { openLatestCanvas } from '@usual-office/session/indexeddb';
import type { CanvasSession } from '../session.ts';

export type CanvasWorkbook = {
  /** The workbook's id. */
  book: string;
  /** This canvas tab's id. */
  tab: string;
  /** The workbook's tabs, this one included. */
  docs: readonly FileRecord[];
};

/** A library tab as the Assets tab shows it: its publication, and its canvas for previews. */
export type LibraryTab = Library & { canvas: Canvas };

/** Another canvas tab of the workbook, with the components it links from this tab's library. */
export type ConsumerTab = {
  tab: string;
  name: string;
  links: readonly { component: string; version: number }[];
};

type Entry = {
  workbook: CanvasWorkbook;
  libraries: readonly LibraryTab[];
  /** The assets the libraries publish, as given to `setLibraries`. */
  assets: readonly LibraryAsset[];
  consumers: readonly ConsumerTab[];
  version: number;
};

const entries = new WeakMap<CanvasSession, Entry>();
// Shared by every editor on the page: a change to a library is news to every canvas using it.
const listeners = new Set<() => void>();

function changed() {
  for (const listener of listeners) listener();
}

/** The workbook of a session's canvas, when it is a workbook's tab. */
export function workbookOf(session: CanvasSession): CanvasWorkbook | undefined {
  return entries.get(session)?.workbook;
}

// Per page by nature: a tab is open once or not; two editors on one tab both see the change
// through the workbook, whichever session it goes through.
/** The canvas tabs open in this page, by tab id: a change to one goes through its session. */
const openTabs = new Map<string, CanvasSession>();

/** The session of a canvas tab open in this page, if it is. */
export function openTab(tab: string): CanvasSession | undefined {
  return openTabs.get(tab);
}

/** Marks a canvas tab open in this page with its session; returns the unmark. */
export function markOpen(tab: string, session: CanvasSession): () => void {
  openTabs.set(tab, session);
  return () => {
    if (openTabs.get(tab) === session) openTabs.delete(tab);
  };
}

/** The libraries a session gives its engine, with their assets, for a change to one of them. */
export function suppliedLibraries(session: CanvasSession): {
  libraries: readonly Library[];
  assets: readonly LibraryAsset[];
} {
  const entry = entries.get(session);
  return {
    libraries: (entry?.libraries ?? []).map(({ tab, name, publication }) => ({
      tab,
      name,
      publication,
    })),
    assets: entry?.assets ?? [],
  };
}

/** The other canvas tabs of the workbook that publish a library. */
export function librariesOf(session: CanvasSession): readonly LibraryTab[] {
  return entries.get(session)?.libraries ?? [];
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** The workbook's other canvas tabs and what they link from this tab's library. */
export function consumersOf(session: CanvasSession): readonly ConsumerTab[] {
  return entries.get(session)?.consumers ?? [];
}

/** Re-renders when the session's workbook or libraries change; returns the libraries. */
export function useLibraries(session: CanvasSession): readonly LibraryTab[] {
  useSyncExternalStore(subscribe, () => entries.get(session)?.version ?? 0);
  return librariesOf(session);
}

type SiblingRead = {
  consumer: ConsumerTab;
  library?: LibraryTab;
  assets: LibraryAsset[];
};

async function readSibling(doc: FileRecord, currentTab: string): Promise<SiblingRead | undefined> {
  // Hydrate directly from IDB v2 binary checkpoint without `checkpointToJson()` -> `fromJson()`
  // double-hydration and without loading asset bytes unless the sibling actually publishes a library.
  const opened = await openLatestCanvas(doc.id, { withAssets: false }).catch(() => undefined);
  if (!opened) return undefined;
  const { canvas, record } = opened;
  const consumer: ConsumerTab = {
    tab: doc.id,
    name: doc.name,
    links: canvas
      .libraryLinks()
      .filter((l) => l.library === currentTab)
      .map(({ component, version }) => ({ component, version })),
  };
  const publication = canvas.publication();
  if (!publication) {
    canvas.free();
    return { consumer, assets: [] };
  }
  const storedAssets = await readCanvasAssets(record).catch(() => new Map<string, Uint8Array>());
  for (const [id, data] of storedAssets) {
    try {
      canvas.fillAsset(id, data);
    } catch {
      // Already populated or unknown asset id.
    }
  }
  const assets: LibraryAsset[] = [];
  const known = new Map(canvas.assets().map((a) => [a.id, a]));
  for (const id of publication.assets) {
    const asset = known.get(id);
    const bytes = storedAssets.get(id);
    if (!asset || !bytes) continue;
    assets.push({
      tab: doc.id,
      id,
      name: asset.name,
      mime: asset.mime,
      ...(asset.font && { font: asset.font }),
      bytes,
    });
  }
  return { consumer, library: { tab: doc.id, name: doc.name, publication, canvas }, assets };
}

/**
 * The publications of the workbook's other canvas tabs, with the assets they publish, and what
 * each links from this tab.
 */
export async function readLibraries(
  workbook: CanvasWorkbook,
): Promise<{ libraries: LibraryTab[]; assets: LibraryAsset[]; consumers: ConsumerTab[] }> {
  const siblings = workbook.docs.filter((d) => d.kind === 'canvas' && d.id !== workbook.tab);
  const results = await Promise.all(siblings.map((doc) => readSibling(doc, workbook.tab)));
  const libraries: LibraryTab[] = [];
  const assets: LibraryAsset[] = [];
  const consumers: ConsumerTab[] = [];
  for (const item of results) {
    if (!item) continue;
    consumers.push(item.consumer);
    if (item.library) libraries.push(item.library);
    for (const asset of item.assets) assets.push(asset);
  }
  return { libraries, assets, consumers };
}

/** Reads the libraries again and gives them to the engine. */
async function sync(session: CanvasSession, workbook: CanvasWorkbook, alive: () => boolean) {
  const { libraries, assets, consumers } = await readLibraries(workbook);
  const entry = entries.get(session);
  if (
    !alive() ||
    !entry ||
    entry.workbook.book !== workbook.book ||
    entry.workbook.tab !== workbook.tab
  ) {
    for (const l of libraries) l.canvas.free();
    return;
  }
  try {
    session.setLibraries(
      libraries.map(({ tab, name, publication }) => ({ tab, name, publication })),
      assets,
    );
  } catch {
    // A canvas reloaded meanwhile: the next sync gives them.
  }
  for (const l of entry.libraries) l.canvas.free();
  entries.set(session, {
    workbook: entry.workbook,
    libraries,
    assets,
    consumers,
    version: entry.version + 1,
  });
  changed();
}

/** Reads the workbook's other canvas tabs again (after Update everywhere wrote them). */
export function resyncLibraries(session: CanvasSession) {
  const workbook = workbookOf(session);
  if (workbook) void sync(session, workbook, () => workbookOf(session) === workbook);
}

/** What the parts show of a workbook's tabs: their ids, names, kinds and order. */
function tabsKey(docs: readonly FileRecord[]): string {
  return docs.map((d) => `${d.id}\0${d.name}\0${d.kind ?? ''}\0${d.hidden ? 1 : 0}`).join('\n');
}

/**
 * Tells the canvas parts which workbook a canvas tab is in, and keeps its libraries current.
 * Called by the canvas tab (shell/CanvasTab.tsx).
 */
export function useCanvasWorkbook(
  session: CanvasSession | undefined,
  file: FileRecord,
  docs: readonly FileRecord[],
) {
  const docsRef = useRef(docs);

  // Keep the workbook record current (e.g., for LinkDialogs) without re-reading libraries.
  useEffect(() => {
    docsRef.current = docs;
    if (!session) return;
    const workbook: CanvasWorkbook = { book: file.book, tab: file.id, docs };
    const before = entries.get(session);
    if (before && before.workbook.book === file.book && before.workbook.tab === file.id) {
      const same = tabsKey(before.workbook.docs) === tabsKey(docs);
      before.workbook = workbook;
      // The same tabs: nothing shown changes. A renamed or added tab is shown (library names).
      if (same) return;
      entries.set(session, { ...before, version: before.version + 1 });
      changed();
      return;
    }
    entries.set(session, {
      workbook,
      libraries: before?.libraries ?? [],
      assets: before?.assets ?? [],
      consumers: before?.consumers ?? [],
      version: (before?.version ?? 0) + 1,
    });
    changed();
  }, [session, file.book, file.id, docs]);

  // Only re-read libraries when the sibling canvas tab set (ids/names) changes.
  const siblingsKey = docs
    .filter((d) => d.kind === 'canvas' && d.id !== file.id)
    .map((d) => `${d.id}\0${d.name}`)
    .join('\n');

  useEffect(() => {
    if (!session) return;
    const unmark = markOpen(file.id, session);
    let alive = true;
    const isAlive = () => alive;
    const currentWorkbook = (): CanvasWorkbook => {
      const existing = entries.get(session)?.workbook;
      if (existing && existing.book === file.book && existing.tab === file.id) return existing;
      return { book: file.book, tab: file.id, docs: docsRef.current };
    };
    const siblingIds = siblingsKey
      ? siblingsKey.split('\n').map((row) => row.slice(0, row.indexOf('\0')))
      : [];
    const runSync = () => void sync(session, currentWorkbook(), isAlive);
    if (siblingIds.length > 0) {
      runSync();
    } else {
      const entry = entries.get(session);
      if (entry && (entry.libraries.length || entry.consumers.length || entry.assets.length)) {
        try {
          session.setLibraries([], []);
        } catch {
          // A canvas reloaded meanwhile.
        }
        for (const l of entry.libraries) l.canvas.free();
        entries.set(session, {
          ...entry,
          libraries: [],
          assets: [],
          consumers: [],
          version: entry.version + 1,
        });
        changed();
      }
    }
    const others = new Set(siblingIds);
    let soon: ReturnType<typeof setTimeout> | undefined;
    const stop = watchSaves((notice) => {
      if (!others.has(notice.file)) return;
      clearTimeout(soon);
      soon = setTimeout(runSync, 50);
    });
    return () => {
      alive = false;
      clearTimeout(soon);
      stop();
      unmark();
    };
  }, [session, file.book, file.id, siblingsKey]);
}
