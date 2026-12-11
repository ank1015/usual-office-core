// A workbook's tabs as the editors show them (decision 0046): read from the open session's book,
// one entry per tab in order, with the names of the workbook and its kinds the editors use.

import type { WorkbookSummary } from '@usual-office/core/backend';
import type { Tab } from '@usual-office/core/book';
import type { Session } from '@usual-office/session';

/** A named group of a workbook's documents (DOCS-BOOK-008). */
export type DocGroup = { id: string; name: string };

/** A tab of the workbook shown. */
export type TabFile = {
  id: string;
  /** The workbook's ID. */
  book: string;
  /** The workbook's name. */
  bookName: string;
  name: string;
  /** Its place among the workbook's tabs. */
  tab: number;
  /** None for a document; a sheet tab has `sheet` too. */
  kind?: 'doc' | 'sheet' | 'canvas' | 'html' | 'slides';
  /** A sheet tab's sheet in the grids. */
  sheet?: string;
  color?: string | null;
  hidden?: boolean;
  /** The group the tab is in; null or absent when it is in none. */
  group?: DocGroup | null;
  /** What an import could not bring over, shown with the tab once (`importNote`). */
  importNote?: string;
  /** When the workbook was made and last changed (ms since the epoch), as its backend lists
   * it (`workbookTimes`); when the session opened it, for a backend that does not. */
  createdAt: number;
  updatedAt: number;
};

/** Whether a tab is kept by the canvas engine: a canvas or an HTML tab's page canvas. */
export function canvasKind(kind: string | undefined): kind is 'canvas' | 'html' {
  return kind === 'canvas' || kind === 'html';
}

/** Whether a tab is kept by the slides engine (SLIDES-TAB-001). */
export function slidesKind(kind: string | undefined): kind is 'slides' {
  return kind === 'slides';
}

/** Whether a tab's content names its assets' bytes apart (canvas, HTML, slides). */
export function assetTabKind(kind: string | undefined): kind is 'canvas' | 'html' | 'slides' {
  return canvasKind(kind) || slidesKind(kind);
}

/** A tab's kind as the book names it. */
export function bookKind(
  file: Pick<TabFile, 'kind' | 'sheet'>,
): 'document' | 'sheet' | 'canvas' | 'html' | 'slides' {
  return file.sheet ? 'sheet' : assetTabKind(file.kind) ? file.kind : 'document';
}

/** The engine target of a tab: `sheets` for a sheet tab, else its own ID. */
export const targetOf = (file: Pick<TabFile, 'id' | 'sheet'>): string =>
  file.sheet ? 'sheets' : file.id;

// Notes an import left for its tabs, shown with the tab until dismissed (DOCS-FILE-029): kept on
// the device, as the editor's other preferences are, by tab ID (unique across workbooks).
const NOTES_KEY = 'usual-office.import-notes';
let importNotes: Map<string, string> | undefined;

function notes(): Map<string, string> {
  if (importNotes) return importNotes;
  try {
    const kept = JSON.parse(localStorage.getItem(NOTES_KEY) ?? '{}') as Record<string, string>;
    importNotes = new Map(Object.entries(kept));
  } catch {
    importNotes = new Map();
  }
  return importNotes;
}

function keepNotes(): void {
  try {
    localStorage.setItem(NOTES_KEY, JSON.stringify(Object.fromEntries(notes())));
  } catch {
    // Not kept: shown in this page only.
  }
}

/** Shows `note` with the tab until the person dismisses it. */
export function noteImport(tab: string, note: string): void {
  notes().set(tab, note);
  keepNotes();
}

/** Forgets a tab's import note: the person dismissed it. */
export function dismissImportNote(tab: string): void {
  if (notes().delete(tab)) keepNotes();
}

/** A book's tab as the editors show it. */
export function tabFile(
  book: { id: string; name: string; createdAt: number; updatedAt: number },
  t: Tab,
  at: number,
): TabFile {
  const kind =
    t.kind === 'sheet'
      ? 'sheet'
      : t.kind === 'canvas' || t.kind === 'html' || t.kind === 'slides'
        ? t.kind
        : undefined;
  const note = notes().get(t.id);
  return {
    id: t.id,
    book: book.id,
    bookName: book.name,
    name: t.name,
    tab: at,
    ...(kind && { kind }),
    ...(t.part && { sheet: t.part }),
    group: t.group ?? null,
    color: t.color ?? null,
    hidden: !!t.hidden,
    ...(note && { importNote: note }),
    createdAt: book.createdAt,
    updatedAt: book.updatedAt,
  };
}

// Each session's workbook's times, as its backend listed them (`workbookTimes`).
const times = new WeakMap<Session, WorkbookTimes>();

/** When a workbook was made and changed, and the tab last shown when it was opened, for a
 * backend that keeps it. */
export type WorkbookTimes = { createdAt: number; updatedAt: number; lastTab?: string };

/** The workbook's times from its backend's list, kept for `tabFiles`. Saving after that
 * changes `updatedAt` in the file status the editors publish, not here. */
export async function workbookTimes(session: Session): Promise<WorkbookTimes> {
  const known = times.get(session);
  if (known) return known;
  const listed = await session.backend.list().then(
    (all) => all.find((w) => w.id === session.id),
    () => undefined,
  );
  const now = Date.now();
  const found: WorkbookTimes = {
    createdAt: listed?.createdAt ?? now,
    updatedAt: listed?.updatedAt ?? now,
    ...(listed?.lastTab !== undefined && { lastTab: listed.lastTab }),
  };
  times.set(session, found);
  return found;
}

/** The workbook's tabs, in order. */
export function tabFiles(session: Session): TabFile[] {
  const value = session.workbook.book.value;
  const now = Date.now();
  const book = {
    id: session.id,
    name: value.name,
    ...(times.get(session) ?? { createdAt: now, updatedAt: now }),
  };
  return value.tabs.map((t, i) => tabFile(book, t, i));
}

/** Whether a tab of the workbook has the name, ignoring case. */
export function hasName(docs: readonly Pick<TabFile, 'name'>[], name: string) {
  return docs.some((doc) => doc.name.toLowerCase() === name.toLowerCase());
}

/** The first of `Prefix N` (N ≥ 1) no tab has. */
function next(docs: readonly Pick<TabFile, 'name'>[], prefix: string): string {
  for (let n = 1; ; n++) if (!hasName(docs, prefix + n)) return prefix + n;
}

export const nextCanvasName = (docs: readonly Pick<TabFile, 'name'>[]) => next(docs, 'Canvas ');
export const nextHtmlName = (docs: readonly Pick<TabFile, 'name'>[]) => next(docs, 'HTML ');
export const nextSlidesName = (docs: readonly Pick<TabFile, 'name'>[]) => next(docs, 'Slides ');

/** A tab name like `name` that no tab of the workbook has: `name`, else `name (2)`, … */
export function freeName(docs: readonly Pick<TabFile, 'name'>[], name: string): string {
  if (!hasName(docs, name)) return name;
  for (let n = 2; ; n++) if (!hasName(docs, `${name} (${n})`)) return `${name} (${n})`;
}

/** `name` when no tab has it; else `Document N`, or `name (N)`. */
export function availableName(docs: readonly Pick<TabFile, 'name'>[], name?: string) {
  if (name && !hasName(docs, name)) return name;
  for (let n = name ? 2 : 1; ; n++) {
    const candidate = name ? name + ' (' + n + ')' : 'Document ' + n;
    if (!hasName(docs, candidate)) return candidate;
  }
}

function groupsOf(docs: readonly Pick<TabFile, 'group'>[]) {
  const groups = new Map<string, DocGroup>();
  for (const doc of docs) if (doc.group) groups.set(doc.group.id, doc.group);
  return [...groups.values()];
}

export { groupsOf };

/** "Group N" with the smallest N no group of the workbook has. */
export function newGroupName(docs: readonly Pick<TabFile, 'group'>[]) {
  const used = new Set(groupsOf(docs).map((g) => g.name.toLowerCase()));
  for (let n = 1; ; n++) if (!used.has('group ' + n)) return 'Group ' + n;
}

/** Workbooks, the last opened first (when the backend keeps it, else the last changed). */
export function recentWorkbooks(all: readonly WorkbookSummary[]): WorkbookSummary[] {
  return all.toSorted((a, b) => (b.openedAt ?? b.updatedAt) - (a.openedAt ?? a.updatedAt));
}
