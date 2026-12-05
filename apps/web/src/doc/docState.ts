// The open document as its ribbon, its status bar and the presence sent read it: the document
// as last drawn, its selection, the marks chosen for what is typed next, its pages and its
// zoom. How this person views it, not what the file holds: nothing of it is an operation. The
// editor (`DocEditor.tsx`) writes it; one document is open at a time.

import type { Border, DocRange, DocStyle, MarkChanges } from '@usual-office/core';
import { useMemo, useSyncExternalStore } from 'react';

import type { modes, markups, markupFilters } from './review/actions.ts';
import type { PartCommands } from './parts/commands.ts';
import type { Edit } from './edits.ts';
import type { DocTextActions, PasteMode } from './ribbonState.ts';
import { DocIndex, type DocSelection, type Place } from './model.ts';
import type { Pieces } from './Piece.tsx';
import { DEFAULT_ZOOM } from './zoom.ts';

export type ZoomFit = 'width' | 'height' | 'multiple';
export type PrintMode = 'print' | 'pdf';

export type DocView = {
  previewStyle?: string | undefined;
  borderPainter: Border | undefined;
  mode: (typeof modes)[number];
  markup: (typeof markups)[number];
  hiddenMarkup: readonly (typeof markupFilters)[number][];
  activeThread: string | undefined;
  activeRevision: string | undefined;
  draft: DocRange | undefined;
  parts: PartCommands | undefined;
  marginPage: number;
  marginSection?: number;
  sectionLayout?: import('./sections.ts').SectionLayout | undefined;
  workbook?: string | undefined;
  documentName?: string;
  documentId: string | undefined;

  selectedLinkedTable?: string | undefined;
  selectedToc: string | undefined;
  painting: boolean;
  pasteOptions:
    | {
        at: Place;
        mode: PasteMode;
        hasLink?: boolean;
        hasText: boolean;
        pick: (mode: PasteMode) => void;
      }
    | undefined;
  index: DocIndex | undefined;
  body: DocIndex | undefined;
  styles: readonly DocStyle[];
  selection: DocSelection | undefined;
  /** Marks chosen with the caret here, for what is typed next (DOCS-EDIT-001). */
  pending: { place: Place; marks: MarkChanges } | undefined;
  /** The page the caret is on, from 1, of all of them. */
  page: number;
  pages: number;
  pieces: Pieces;
  ruler: boolean;
  showMarks: boolean;
  reader: boolean;
  printMode: PrintMode | undefined;
  separatePages: boolean;
  zoomFit: ZoomFit | undefined;
  fit: ((mode: ZoomFit) => void) | undefined;
  /** Workbook zoom, in percent (DOCS-TAB-003). */
  zoom: number;
  /** What the ribbon's controls do, while a document is drawn. */
  actions: DocTextActions | undefined;
  /** What finding and replacing does, while a document is drawn. */
  finder: DocFinder | undefined;
  cropping: boolean;
  pictureEditing?: import('./picture/Picture.tsx').Editing | undefined;
  pickPicture: (() => void) | undefined;
};

export type DocFinder = {
  /** Puts the selection on a match and shows it, the keyboard left where it is. */
  select: (selection: DocSelection, reveal?: boolean) => void;
  /** Applies a change as one, its selection after; false when none of it was taken. */
  perform: (edit: Edit, repeat?: () => void) => boolean;
  /** The document as it is now, a change just applied too. */
  current: () => DocIndex | undefined;
  selection: () => DocSelection | undefined;
};

const DEFAULTS: DocView = {
  borderPainter: undefined,
  mode: 'Editing',
  markup: 'All Markup',
  hiddenMarkup: [],
  activeThread: undefined,
  activeRevision: undefined,
  draft: undefined,
  parts: undefined,
  marginPage: 1,
  documentId: undefined,

  selectedToc: undefined,
  painting: false,
  pasteOptions: undefined,
  body: undefined,
  index: undefined,
  styles: [],
  selection: undefined,
  pending: undefined,
  page: 1,
  pages: 1,
  pieces: new Map(),
  ruler: false,
  showMarks: false,
  reader: false,
  printMode: undefined,
  separatePages: true,
  zoomFit: undefined,
  fit: undefined,
  zoom: DEFAULT_ZOOM,
  actions: undefined,
  finder: undefined,
  cropping: false,
  pickPicture: undefined,
};

let view = DEFAULTS;
const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function setDocView(next: Partial<DocView>) {
  if (next.activeThread) next = { ...next, activeRevision: undefined };
  else if (next.activeRevision) next = { ...next, activeThread: undefined };
  if (
    view.cropping &&
    'selection' in next &&
    (next.selection?.anchor.paragraph !== view.selection?.anchor.paragraph ||
      next.selection?.anchor.at !== view.selection?.anchor.at ||
      next.selection?.focus.at !== view.selection?.focus.at)
  )
    next = { ...next, cropping: false };
  const changed = (Object.keys(next) as (keyof DocView)[]).some((key) => next[key] !== view[key]);
  if (!changed) return;
  view = { ...view, ...next };
  for (const listener of listeners) listener();
}

export function focusedParagraph(v: DocView) {
  return v.selection && v.index?.paragraph(v.selection.focus.paragraph);
}

export function docView(): DocView {
  return view;
}

/** Equality for fixed sets of displayed control values. */
export function sameValues<T extends object>(a: T, b: T) {
  return (Object.keys(a) as (keyof T)[]).every((k) => Object.is(a[k], b[k]));
}

function selectedSnapshot<T>(select?: (v: DocView) => T, equal?: (a: T, b: T) => boolean) {
  if (!select) return docView;
  if (!equal) return () => select(view);
  // React reads the snapshot several times around a commit. Retain the previous projection
  // when a new document view has the same displayed values.
  let previous: DocView | undefined;
  let value: T;
  return () => {
    if (previous !== view) {
      const next = select(view);
      if (!previous || !equal(value, next)) value = next;
      previous = view;
    }
    return value;
  };
}

export function useDocView(): DocView;
export function useDocView<T>(select: (view: DocView) => T, equal?: (a: T, b: T) => boolean): T;
export function useDocView<T>(select?: (view: DocView) => T, equal?: (a: T, b: T) => boolean) {
  const snapshot = useMemo(() => selectedSnapshot(select, equal), [select, equal]);
  return useSyncExternalStore<DocView | T>(subscribe, snapshot);
}

export function setZoom(zoom: number, zoomFit?: ZoomFit) {
  setDocView({ zoom, zoomFit });
}

export function openPrintPreview(mode: PrintMode) {
  if (view.reader || view.printMode) return;
  view.finder?.selection();
  setDocView({ printMode: mode });
}

/** Mode, markup and filters, zoom and fit, ruler, marks, page separation and reader belong to the workbook. */
export function resetDocView(sameWorkbook = false) {
  const { mode, markup, hiddenMarkup, zoom, zoomFit, ruler, showMarks, separatePages, reader } =
    view;
  view = sameWorkbook
    ? {
        ...DEFAULTS,
        mode,
        markup,
        hiddenMarkup,
        zoom,
        zoomFit,
        ruler,
        showMarks,
        separatePages,
        reader,
      }
    : DEFAULTS;
  for (const listener of listeners) listener();
}

/** An empty document's index, for what is drawn before the first. */
export const NO_DOC = new DocIndex({
  page: { width: 612, height: 792, margins: { top: 72, right: 72, bottom: 72, left: 72 } },
  blocks: [],
  header: [],
  footer: [],
  notes: [],
});
