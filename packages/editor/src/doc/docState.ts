// The open document as its ribbon, its status bar and the presence sent read it: the document
// as last drawn, its selection, the marks chosen for what is typed next, its pages and its
// zoom. How this person views it, not what the file holds: nothing of it is an operation. The
// editor (`DocEditor.tsx`) writes it; one document is open at a time in each editor, and each
// editor on a page has its own (`docStateOf`).

import type { Border, DocRange, DocStyle, MarkChanges } from '@usual-office/core/docs';
import { useContext, useState, useSyncExternalStore } from 'react';

import { TabActiveContext } from '../editor/ribbon/tabActive.ts';
import {
  currentEditor,
  type EditorInstance,
  type EditorMode,
  instanceOf,
  useEditorInstance,
} from '../host.tsx';

import { modes, type markups, type markupFilters } from './review/actions.ts';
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

/**
 * One editor's view of its open document (`docStateOf`): each editor on a page has its own, so
 * what one selects, zooms or opens is not another's.
 */
export type DocMode = (typeof modes)[number];

/** The modes a person may choose where the host allows `mode` (`WorkbookEditor`'s). */
export function modesFor(mode: EditorMode, comments = true): readonly DocMode[] {
  if (mode === 'edit') return ['Editing', 'Reviewing', 'Viewing'];
  if (mode === 'suggest') return ['Reviewing', 'Viewing'];
  // Commenting is the built-in comments' (extensions/builtIns.ts): without them, only viewing.
  if (mode === 'comment' && comments) return ['Commenting', 'Viewing'];
  return ['Viewing'];
}

export class DocState {
  /** The editor whose document it is; none in a test of the view alone. */
  readonly editor: Pick<EditorInstance, 'instances'> | undefined;
  constructor(editor?: Pick<EditorInstance, 'instances'>) {
    this.editor = editor;
  }

  #view = DEFAULTS;
  #allowed: readonly DocMode[] = modesFor('edit');
  readonly #listeners = new Set<() => void>();

  /** The modes the host allows; the view leaves any other for the first of them. */
  get allowed(): readonly DocMode[] {
    return this.#allowed;
  }

  readonly allow = (allowed: readonly DocMode[]) => {
    this.#allowed = allowed;
    if (!allowed.includes(this.#view.mode)) this.set({ mode: allowed[0] ?? 'Viewing' });
  };

  readonly subscribe = (listener: () => void) => {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  };

  /** The view as it is now. */
  readonly view = (): DocView => this.#view;

  readonly set = (next: Partial<DocView>) => {
    const view = this.#view;
    if (next.mode !== undefined && !this.#allowed.includes(next.mode)) {
      const { mode: _refused, ...rest } = next;
      next = rest;
    }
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
    this.#view = { ...view, ...next };
    this.#notify();
  };

  readonly setZoom = (zoom: number, zoomFit?: ZoomFit) => {
    this.set({ zoom, zoomFit });
  };

  readonly openPrintPreview = (mode: PrintMode) => {
    const view = this.#view;
    if (view.reader || view.printMode) return;
    view.finder?.selection();
    this.set({ printMode: mode });
  };

  /** Mode, markup and filters, zoom and fit, ruler, marks, page separation and reader belong to the workbook. */
  readonly reset = (sameWorkbook = false) => {
    const { mode, markup, hiddenMarkup, zoom, zoomFit, ruler, showMarks, separatePages, reader } =
      this.#view;
    this.#view = sameWorkbook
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
    if (!this.#allowed.includes(this.#view.mode))
      this.#view = { ...this.#view, mode: this.#allowed[0] ?? 'Viewing' };
    this.#notify();
  };

  #notify() {
    for (const listener of this.#listeners) listener();
  }
}

/** `editor`'s view of its document. */
export function docStateOf(editor: Pick<EditorInstance, 'instances'>): DocState {
  return instanceOf(editor, DocState, () => new DocState(editor));
}

/**
 * The view of the document of the editor the person works in (host.tsx `currentEditor`): for a
 * command run from the ribbon, a menu or a key, which acts where it was chosen. What runs as an
 * editor draws (a render, an effect, the controller) is given its editor's instead.
 */
export function currentDocState(): DocState {
  return docStateOf(currentEditor());
}

/** This editor's view of its document. */
export function useDocState(): DocState {
  return docStateOf(useEditorInstance());
}

export function focusedParagraph(v: DocView) {
  return v.selection && v.index?.paragraph(v.selection.focus.paragraph);
}

/** Equality for fixed sets of displayed control values. */
export function sameValues<T extends object>(a: T, b: T) {
  return (Object.keys(a) as (keyof T)[]).every((k) => Object.is(a[k], b[k]));
}

const noopUnsubscribe = () => undefined;
const frozenSubscribe = () => noopUnsubscribe;

/** Stateful snapshot reader shared by `useDocView`: retains the last projected reference across
 * inline arrow selectors and freezes updates while a ribbon tab is hidden. */
export function createDocViewReader<T>() {
  let cache:
    { view: DocView; select: ((view: DocView) => T) | undefined; value: T | DocView } | undefined;
  return (
    view: DocView,
    select: ((view: DocView) => T) | undefined,
    equal: ((a: T, b: T) => boolean) | undefined,
    active = true,
  ): DocView | T => {
    // Hidden ribbon tabs freeze their snapshot after initial mount until shown or searched.
    if (!active && cache !== undefined) return cache.value;
    if (!select) {
      cache = { view, select: undefined, value: view };
      return view;
    }
    if (cache !== undefined && cache.view === view && cache.select === select) {
      return cache.value;
    }
    const next = select(view);
    if (
      cache !== undefined &&
      (Object.is(cache.value, next) || (equal !== undefined && equal(cache.value as T, next)))
    ) {
      cache.view = view;
      cache.select = select;
      return cache.value;
    }
    cache = { view, select, value: next };
    return next;
  };
}

/** Snapshot reader helper for tests and imperative callers. */
export function createDocViewSnapshot<T>(
  state: DocState,
  getSelect: () => ((view: DocView) => T) | undefined,
  getEqual: () => ((a: T, b: T) => boolean) | undefined,
  isActive: () => boolean = () => true,
): () => DocView | T {
  const read = createDocViewReader<T>();
  return () => read(state.view(), getSelect(), getEqual(), isActive());
}

export function useDocView(): DocView;
export function useDocView<T>(select: (view: DocView) => T, equal?: (a: T, b: T) => boolean): T;
export function useDocView<T>(select?: (view: DocView) => T, equal?: (a: T, b: T) => boolean) {
  const state = useDocState();
  const active = useContext(TabActiveContext);
  const [read] = useState(() => createDocViewReader<T>());
  return useSyncExternalStore<DocView | T>(active ? state.subscribe : frozenSubscribe, () =>
    read(state.view(), select, equal, active),
  );
}

/** An empty document's index, for what is drawn before the first. */
export const NO_DOC = new DocIndex({
  page: { width: 612, height: 792, margins: { top: 72, right: 72, bottom: 72, left: 72 } },
  blocks: [],
  header: [],
  footer: [],
  notes: [],
});
