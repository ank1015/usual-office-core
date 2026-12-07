// The workbook around an open canvas tab: its book, its tab and the workbook's tabs, for the
// parts that reach other tabs (CANVAS-COMP-029 libraries, CANVAS-LINK-010 sources). The canvas
// tab calls `useCanvasWorkbook` once; the libraries are given to the engine with
// `canvas.setLibraries` when the canvas opens and whenever another canvas tab of the workbook
// saves (it may have published).

import { Canvas, type Library, type LibraryAsset } from '@usual-office/core/canvas';
import { useEffect, useSyncExternalStore } from 'react';

import { type FileRecord, readCanvasAssets, readFile, watchSaves } from '../../storage.ts';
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
const listeners = new Set<() => void>();

function changed() {
  for (const listener of listeners) listener();
}

/** The workbook of a session's canvas, when it is a workbook's tab. */
export function workbookOf(session: CanvasSession): CanvasWorkbook | undefined {
  return entries.get(session)?.workbook;
}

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

/** A canvas tab's stored file, read now: its JSON and its asset bytes. */
async function readTab(id: string) {
  const record = await readFile(id);
  if (!record) return undefined;
  return { content: record.content, assets: await readCanvasAssets(id) };
}

/**
 * The publications of the workbook's other canvas tabs, with the assets they publish, and what
 * each links from this tab.
 */
export async function readLibraries(
  workbook: CanvasWorkbook,
): Promise<{ libraries: LibraryTab[]; assets: LibraryAsset[]; consumers: ConsumerTab[] }> {
  const libraries: LibraryTab[] = [];
  const assets: LibraryAsset[] = [];
  const consumers: ConsumerTab[] = [];
  for (const doc of workbook.docs) {
    if (doc.kind !== 'canvas' || doc.id === workbook.tab) continue;
    const stored = await readTab(doc.id).catch(() => undefined);
    if (!stored) continue;
    let canvas: Canvas;
    try {
      canvas = Canvas.fromJson(stored.content, stored.assets);
    } catch {
      continue;
    }
    consumers.push({
      tab: doc.id,
      name: doc.name,
      links: canvas
        .libraryLinks()
        .filter((l) => l.library === workbook.tab)
        .map(({ component, version }) => ({ component, version })),
    });
    const publication = canvas.publication();
    if (!publication) {
      canvas.free();
      continue;
    }
    libraries.push({ tab: doc.id, name: doc.name, publication, canvas });
    const known = new Map(canvas.assets().map((a) => [a.id, a]));
    for (const id of publication.assets) {
      const asset = known.get(id);
      const bytes = stored.assets.get(id);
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
  }
  return { libraries, assets, consumers };
}

/** Reads the libraries again and gives them to the engine. */
async function sync(session: CanvasSession, workbook: CanvasWorkbook, alive: () => boolean) {
  const { libraries, assets, consumers } = await readLibraries(workbook);
  const entry = entries.get(session);
  if (!alive() || !entry || entry.workbook !== workbook) {
    for (const l of libraries) l.canvas.free();
    return;
  }
  try {
    session.canvas.setLibraries(
      libraries.map(({ tab, name, publication }) => ({ tab, name, publication })),
      assets,
    );
  } catch {
    // A canvas reloaded meanwhile: the next sync gives them.
  }
  for (const l of entry.libraries) l.canvas.free();
  entries.set(session, { workbook, libraries, assets, consumers, version: entry.version + 1 });
  changed();
}

/** Reads the workbook's other canvas tabs again (after Update everywhere wrote them). */
export function resyncLibraries(session: CanvasSession) {
  const workbook = workbookOf(session);
  if (workbook) void sync(session, workbook, () => workbookOf(session) === workbook);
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
  useEffect(() => {
    if (!session) return;
    const workbook: CanvasWorkbook = { book: file.book, tab: file.id, docs };
    const before = entries.get(session);
    entries.set(session, {
      workbook,
      libraries: before?.libraries ?? [],
      assets: before?.assets ?? [],
      consumers: before?.consumers ?? [],
      version: (before?.version ?? 0) + 1,
    });
    changed();
    const unmark = markOpen(file.id, session);
    let alive = true;
    const isAlive = () => alive;
    void sync(session, workbook, isAlive);
    const others = new Set(
      docs.filter((d) => d.kind === 'canvas' && d.id !== file.id).map((d) => d.id),
    );
    let soon: ReturnType<typeof setTimeout> | undefined;
    const stop = watchSaves((notice) => {
      if (!others.has(notice.file)) return;
      clearTimeout(soon);
      soon = setTimeout(() => void sync(session, workbook, isAlive), 50);
    });
    return () => {
      alive = false;
      clearTimeout(soon);
      stop();
      unmark();
    };
  }, [session, file.book, file.id, docs]);
}
