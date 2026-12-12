// The open canvas of a canvas tab: the engine handle, what the editor shows and has selected,
// and the one way to change the canvas, `apply`, which records the undo step and schedules the
// save (CANVAS-EDIT-045, CANVAS-STAGE-034). See README.md.
import {
  currentEditor,
  type EditorHost,
  type EditorInstance,
  type EditorMode,
  type Going,
} from '../host.tsx';
import type { Route } from '../route.ts';
import {
  Canvas,
  CoreError,
  type Applied,
  type Author,
  type Change,
  type Library,
  type LibraryAsset,
  type Op,
} from '@usual-office/core/canvas';
import { useState, useSyncExternalStore } from 'react';

import { CanvasMirror } from './mirror.ts';
import { UndoHistory, type Step } from './undo.ts';
import { isBuiltIn } from '../extensions/registry.ts';

/** CANVAS-STAGE-001's modes. */
export type CanvasMode = 'editing' | 'prototype' | 'comment' | 'viewing';

/** The modes the host allows (`WorkbookEditor`'s `mode`), the first one a canvas falls back to. */
export function canvasModesFor(mode: EditorMode, comments = true): readonly CanvasMode[] {
  const all: readonly CanvasMode[] =
    mode === 'edit'
      ? ['editing', 'prototype', 'comment', 'viewing']
      : // A canvas has no suggestions: suggesting hosts may comment.
        mode === 'suggest' || mode === 'comment'
        ? ['comment', 'viewing']
        : ['viewing'];
  // Commenting is the built-in comments' (extensions/builtIns.ts): gone when a host replaces them.
  return comments ? all : all.filter((m) => m !== 'comment');
}
/** CANVAS-STAGE-007's tools (Zoom is a held key, Comment a mode). */
/** `interact` passes the pointer and keys to an HTML tab's page (HTML-VIEW-002). */
export type ToolId =
  'select' | 'hand' | 'frame' | 'rectangle' | 'ellipse' | 'pen' | 'text' | 'interact';
/** Picked elements: of one frame (CANVAS-EDIT-008). */
export type Picked = { frame: string; elements: readonly string[] };
/** CANVAS-STAGE-003: design point `p` is drawn at stage origin + (x, y) + p × zoom. */
export type Camera = { x: number; y: number; zoom: number };

/** What the editor shows and has selected. A new object on every change. */
export type CanvasView = {
  page: string;
  /** Selected frames of the shown page, in the order they were selected. */
  selection: readonly string[];
  /** Picked elements, set by the frame editing code (CANVAS-EDIT); `null` when none. */
  picked: Picked | null;
  mode: CanvasMode;
  tool: ToolId;
  camera: Camera;
  /**
   * Counts this session's changes to the canvas: every applied batch, undo, redo and reload. Local,
   * so two canvases (before and after a reload) never share one, as their engine revisions may.
   */
  generation: number;
  canUndo: boolean;
  canRedo: boolean;
};

/** The view as `useCanvasSession` gives it: everything but the camera. */
export type SettledView = Omit<CanvasView, 'camera'>;

export type ApplyOptions = {
  /** The join key (CANVAS-EDIT-045): batches with the same key within 1,500 ms are one step. */
  join?: string | undefined;
  /** Frames to select after the batch (on the page shown then). */
  select?: readonly string[] | undefined;
  /** Shows this page after the batch. */
  page?: string | undefined;
  /** Applies even in Viewing (for reads that need a unit, never for edits). */
  viewing?: boolean | undefined;
  /**
   * `false` leaves the batch out of the undo history: a link's update from its source
   * (CANVAS-LINK-004). In Viewing such a batch is shown and not saved.
   */
  undo?: false | undefined;
  /**
   * The frames' revisions the editor showed when the gesture began (CANVAS-AGENT-004): a frame
   * changed since (another browser tab, an agent) refuses the batch with `conflict`.
   */
  ifRevision?: Readonly<Record<string, number>> | undefined;
  /**
   * Who the batch is by, when not the local person: an agent working in the app
   * (CANVAS-AGENT-001), recorded as the changed frames' `updatedBy`. Undo and redo are the
   * person's.
   */
  author?: Author | undefined;
};

/** Said when a gesture's frames changed elsewhere while it ran (CANVAS-AGENT-004). */
export const GESTURE_CONFLICT =
  'This frame changed elsewhere while you were editing it. Try again.';

/** The revisions of frames as shown now, for `ifRevision`. */
export const revisionsOf = (frames: readonly { id: string; revision: number }[]) =>
  Object.fromEntries(frames.map((f) => [f.id, f.revision]));

/** Why a batch reached the canvas: `follow` is a batch of the workbook's log (another page's
 * change, or an own change taken back or applied again over others'). */
export type AppliedSource = 'edit' | 'undo' | 'redo' | 'reload' | 'follow';
/** `undo: false` marks a batch left out of the history (a link's update). */
export type AppliedEvent = {
  applied: Applied | undefined;
  source: AppliedSource;
  undo?: false;
  /** The batches applied, in order (none for a reload): what replays the change elsewhere. */
  batches?: readonly (readonly Op[])[] | undefined;
};

export const UNDO_REFUSED = "This change can't be undone because the frame has changed since.";

/** The person at this browser (README "Operations"). */
export function localAuthor(name: string): Author {
  return { id: 'local', kind: 'person', name: name.trim().slice(0, 100) || 'You' };
}

/** A change's envelope as a batch is applied under it: the element ids it creates are worked
 * out from its ID (CHANGE-ID-001). */
export type LogEnvelope = { id: string; author: Author; at: number };

/** The workbook's log a canvas tab's changes are committed to (spec/changes "The log"). */
export type CanvasLog = {
  /** The envelope of a change made now. */
  begin(): LogEnvelope;
  /** The batches applied under `change`, in order, each with its reverse: one change. */
  record(change: LogEnvelope, batches: readonly { ops: Op[]; reverse: Op[] }[]): void;
  /** A link's update applied in Viewing, under `context`: shown and not saved
   * (CANVAS-LINK-004). Without this, it is recorded as any batch. */
  show?(ops: Op[], reverse: Op[], context: Parameters<Canvas['apply']>[1]): void;
};

export type SessionOptions = {
  /** Who works here, or where to read it each time (the workbook's author, who may be named
   * anew). */
  author: Author | (() => Author);
  /** Where each change is committed; without it, changes are this session's alone. */
  log?: CanvasLog | undefined;
  /** Called after every change to the canvas: schedules the save. */
  changed?: (() => void) | undefined;
  /** Says a refusal to the person (a toast). */
  report?: ((message: string) => void) | undefined;
  /** The clock (tests). */
  now?: (() => number) | undefined;
  /** The page to show first. */
  page?: string | undefined;
  /** The workbook tab it is. */
  tab?: string | undefined;
  /** The tab just added (SLIDES-TAB-003): while it is, an undo with no step of its own takes
   * it away. */
  added?: AddedTab | undefined;
};

/** Whether a tab is the one just added to its workbook, and taking it away. */
export type AddedTab = {
  canUndo(): boolean;
  undo(): Promise<boolean>;
};

/** How many pages' cameras are kept (CANVAS-STAGE-003). */
const CAMERAS = 64;

export class CanvasSession {
  /** Goes elsewhere: the editor this session is shown in sets it (host.tsx). */
  navigate: (route: Route, going?: Going) => void = () => undefined;
  /** The host of the editor this session is shown in, which sets it: its route, services, root
   * and own values (host.tsx). None until it is shown. */
  host: EditorHost | undefined;
  /** The editor this session is shown in: where its dialogs, panes and toasts show. Until it is
   * shown, the one the person works in. */
  get editor(): EditorInstance {
    return this.host ?? currentEditor();
  }
  #canvas: Canvas;
  readonly mirror: CanvasMirror;
  #view: CanvasView;
  #settled: CanvasView;
  #disposed = false;
  #history = new UndoHistory();
  #listeners = new Set<() => void>();
  #cameraListeners = new Set<(camera: Camera) => void>();
  #appliedListeners = new Set<(event: AppliedEvent) => void>();
  #settlers = new Set<() => Promise<void>>();
  #disposers = new Set<() => void>();
  #cameras = new Map<string, Camera>();
  #options: SessionOptions;
  #busy = false;
  #deltaSynced = false;

  /**
   * Whether this is an HTML tab's page (spec/html): its one frame is never selected as a frame,
   * and the camera follows the page's view (`page/pageView.ts`) rather than the person.
   */
  readonly page: boolean;
  /** While set, every camera is replaced by what it gives (an HTML tab's pinned camera). */
  cameraLock: ((camera: Camera) => Camera) | undefined;

  /** Who works here: the workbook's author, as it is named now. */
  get author(): Author {
    const { author } = this.#options;
    return typeof author === 'function' ? author() : author;
  }

  constructor(canvas: Canvas, options: SessionOptions) {
    this.page = canvas.pageKind === 'html';
    this.#canvas = canvas;
    this.mirror = new CanvasMirror(canvas);
    this.#attachCanvas(canvas);
    this.#options = options;
    const pages = this.mirror.pages;
    const page = pages.find((p) => p.id === options.page)?.id ?? pages[0]?.id ?? 'p1';
    this.#view = {
      page,
      selection: [],
      picked: null,
      mode: 'editing',
      tool: 'select',
      camera: { x: 80, y: 80, zoom: 1 },
      generation: 0,
      canUndo: options.added?.canUndo() ?? false,
      canRedo: false,
    };
    this.#settled = this.#view;
  }

  /**
   * The engine handle. Read from it freely; change it only through `apply`. A reload replaces it
   * and frees the one before, so read it here each time rather than keeping it.
   */
  get canvas(): Canvas {
    if (this.#disposed) throw new Error('This canvas was closed.');
    return this.#canvas;
  }

  get view(): CanvasView {
    return this.#view;
  }

  /** The workbook tab the canvas is, when it is one. */
  get tab(): string | undefined {
    return this.#options.tab;
  }

  // Subscriptions.

  /** For `useSyncExternalStore`: called after every change of `view`. */
  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };

  getView = (): CanvasView => this.#view;

  /** The view as of its last change other than the camera's (`useCanvasSession`). */
  getSettledView = (): SettledView => this.#settled;

  /** Called after every batch that reached the canvas, with its changes. */
  #filledListeners = new Set<(asset: string) => void>();

  /** Called when a loading asset gets its bytes (`fillAsset`). */
  onAssetFilled(listener: (asset: string) => void): () => void {
    this.#filledListeners.add(listener);
    return () => this.#filledListeners.delete(listener);
  }

  /**
   * Gives an asset the canvas opened loading its bytes (CANVAS-MODEL-002): not an edit, so
   * nothing is saved or undone. False when the canvas has no such asset loading now.
   */
  fillAsset(asset: string, bytes: Uint8Array): boolean {
    if (this.#disposed || !this.#canvas.loadingAssets().includes(asset)) return false;
    try {
      this.#canvas.fillAsset(asset, bytes);
    } catch {
      return false;
    }
    for (const listener of this.#filledListeners) listener(asset);
    // What shows the asset (its size, its panel) draws again from the mirror.
    this.#set({ generation: this.#view.generation + 1 });
    return true;
  }

  onApplied(listener: (event: AppliedEvent) => void): () => void {
    this.#appliedListeners.add(listener);
    return () => this.#appliedListeners.delete(listener);
  }

  /**
   * Work to finish before undo or redo (CANVAS-EDIT-045: each frame's pending commit). The
   * frame host adds one that sends `uo:settle` to every frame.
   */
  addSettler(settle: () => Promise<void>): () => void {
    this.#settlers.add(settle);
    return () => this.#settlers.delete(settle);
  }

  /** Non-React camera listener for 60fps imperative DOM transforms (Stage world, etc.). */
  onCamera(listener: (camera: Camera) => void): () => void {
    this.#cameraListeners.add(listener);
    return () => this.#cameraListeners.delete(listener);
  }

  #set(next: Partial<CanvasView>): void {
    const prevCamera = this.#view.camera;
    this.#view = { ...this.#view, ...next };
    // Panning and zooming change only the camera: what draws without it does not re-render.
    if (Object.keys(next).some((key) => key !== 'camera')) this.#settled = this.#view;
    if (this.#view.camera !== prevCamera && this.#cameraListeners.size > 0) {
      for (const listener of this.#cameraListeners) listener(this.#view.camera);
    }
    for (const listener of this.#listeners) listener();
  }

  // View state.

  get viewing(): boolean {
    return this.#view.mode === 'viewing';
  }

  showPage(page: string): void {
    if (page === this.#view.page) return;
    if (!this.mirror.pageById.has(page)) return;
    this.#rememberCamera();
    const camera = this.#cameras.get(page) ?? this.fitPage?.(page);
    this.#set({ page, selection: [], picked: null, ...(camera && { camera }) });
  }

  /**
   * The camera of a page shown for the first time (CANVAS-STAGE-004's entering), set by the
   * stage; without it the camera stays as it was.
   */
  fitPage: ((page: string) => Camera | undefined) | undefined;

  /** The camera the page had when last shown this session, if any (CANVAS-STAGE-003). */
  cameraOf(page: string): Camera | undefined {
    return page === this.#view.page ? this.#view.camera : this.#cameras.get(page);
  }

  setCamera(wanted: Camera): void {
    const camera = this.cameraLock ? this.cameraLock(wanted) : wanted;
    const old = this.#view.camera;
    if (old.x === camera.x && old.y === camera.y && old.zoom === camera.zoom) return;
    this.#set({ camera });
  }

  #rememberCamera(): void {
    const page = this.#view.page;
    this.#cameras.delete(page);
    this.#cameras.set(page, this.#view.camera);
    while (this.#cameras.size > CAMERAS) {
      const oldest = this.#cameras.keys().next().value;
      if (oldest === undefined) break;
      this.#cameras.delete(oldest);
    }
  }

  /** Selects frames of the shown page (unknown ids are left out) and drops the picked elements. */
  select(frames: readonly string[]): void {
    if (this.page) {
      if (this.#view.selection.length || this.#view.picked)
        this.#set({ selection: [], picked: null });
      return;
    }
    const onPage = new Set(this.mirror.framesOnPage(this.#view.page).map((f) => f.id));
    const selection = [...new Set(frames)].filter((f) => onPage.has(f));
    const same =
      selection.length === this.#view.selection.length &&
      selection.every((f, i) => f === this.#view.selection[i]);
    if (same && this.#view.picked === null) return;
    this.#set({ selection: same ? this.#view.selection : selection, picked: null });
  }

  /** Supplies sibling workbook libraries to the engine and patches the mirror incrementally. */
  setLibraries(libraries: Library[], assets: LibraryAsset[] = []): void {
    this.#libraries = { libraries, assets };
    this.#canvas.setLibraries(libraries, assets);
    const delta = this.#canvas.consumeEditorDelta();
    if (delta) this.mirror.applyDelta(delta);
  }

  /** Picks elements of one frame (CANVAS-EDIT-008); `null` drops them. Selects that frame. */
  pick(picked: Picked | null): void {
    if (picked === null || picked.elements.length === 0) {
      if (this.page && this.#view.selection.length) this.#set({ picked: null, selection: [] });
      else if (this.#view.picked !== null) this.#set({ picked: null });
      return;
    }
    this.#set({
      picked: { frame: picked.frame, elements: [...picked.elements] },
      selection: [picked.frame],
    });
  }

  /** The modes the host and the installed extensions allow. */
  get modes(): readonly CanvasMode[] {
    return canvasModesFor(
      this.host?.mode ?? 'edit',
      isBuiltIn(this.editor, 'usual-office.comments'),
    );
  }

  setMode(mode: CanvasMode): void {
    if (!this.modes.includes(mode)) return;
    if (mode === this.#view.mode) return;
    // An HTML tab is viewed as a browser shows it: its page has the pointer (HTML-VIEW-002).
    const viewTool = this.page ? 'interact' : 'select';
    let tool = this.#view.tool;
    if (mode === 'viewing' && tool !== 'hand') tool = viewTool;
    else if (this.#view.mode === 'viewing' && this.page && tool === 'interact') tool = 'select';
    this.#set({ mode, tool });
  }

  setTool(tool: ToolId): void {
    if (this.viewing && tool !== 'hand' && tool !== (this.page ? 'interact' : 'select')) return;
    if (tool === this.#view.tool) return;
    this.#set({ tool });
  }

  // Changing the canvas.

  /** What a batch is applied under: with a log, its change's envelope. */
  #context(options: ApplyOptions = {}, change?: LogEnvelope) {
    return {
      author: options.author ?? change?.author ?? this.author,
      at: change?.at ?? (this.#options.now ?? Date.now)(),
      ...(options.ifRevision && { ifRevision: { ...options.ifRevision } }),
      ...(change && { change: change.id }),
    };
  }

  /** Whether a batch is shown and not saved: a link's update in Viewing (CANVAS-LINK-004). */
  #shown(options: ApplyOptions): boolean {
    return this.viewing && options.undo === false && this.#options.log?.show !== undefined;
  }

  /** Commits an applied batch as one change of the log. */
  #record(change: LogEnvelope, author: Author, ops: Op | Op[], applied: Applied) {
    this.#options.log?.record({ ...change, author }, [
      { ops: asBatch(ops), reverse: applied.reverse },
    ]);
  }

  /**
   * Applies one batch as the local person (or `options.author`), records its undo step,
   * commits it and tells the subscribers. Refused (or in Viewing): says why and returns
   * `undefined`.
   */
  apply(ops: Op | Op[], options: ApplyOptions = {}): Applied | undefined {
    if (this.viewing && !options.viewing) return undefined;
    const shown = this.#shown(options);
    const change = shown ? undefined : this.#options.log?.begin();
    const context = this.#context(options, change);
    let applied: Applied;
    this.#deltaSynced = false;
    try {
      applied = this.#canvas.apply(ops, context);
    } catch (error) {
      this.#refused(error);
      return undefined;
    }
    if (change) this.#record(change, context.author, ops, applied);
    else if (shown) this.#options.log?.show?.(asBatch(ops), applied.reverse, context);
    if (options.undo !== false)
      this.#history.record(applied.reverse, applied.changes, options.join, context.at);
    this.#after(
      {
        applied,
        source: 'edit',
        batches: [asBatch(ops)],
        ...(options.undo === false && { undo: false }),
      },
      options,
    );
    return applied;
  }

  /**
   * As `apply`, but throws the engine's `CoreError` for a refused batch, for callers that say
   * the refusal themselves.
   */
  applyOrThrow(ops: Op | Op[], options: ApplyOptions = {}): Applied {
    if (this.viewing && !options.viewing) throw new CoreError('viewing', 'Viewing changes nothing');
    const shown = this.#shown(options);
    const change = shown ? undefined : this.#options.log?.begin();
    const context = this.#context(options, change);
    this.#deltaSynced = false;
    const applied = this.#canvas.apply(ops, context);
    if (change) this.#record(change, context.author, ops, applied);
    else if (shown) this.#options.log?.show?.(asBatch(ops), applied.reverse, context);
    if (options.undo !== false)
      this.#history.record(applied.reverse, applied.changes, options.join, context.at);
    this.#after(
      {
        applied,
        source: 'edit',
        batches: [asBatch(ops)],
        ...(options.undo === false && { undo: false }),
      },
      options,
    );
    return applied;
  }

  /** Ends joining, so the next batch is a step of its own whatever its key. */
  sealStep(): void {
    this.#history.seal();
  }

  #refused(error: unknown): void {
    if (error instanceof CoreError && error.code === 'conflict') {
      // What the gesture began from is gone: show the canvas as it is now, and say so.
      this.mirror.syncAll(this.#canvas);
      this.#set({ generation: this.#view.generation + 1 });
      this.#options.report?.(GESTURE_CONFLICT);
      return;
    }
    const message =
      error instanceof CoreError
        ? error.message
        : error instanceof Error
          ? error.message
          : String(error);
    this.#options.report?.(message);
  }

  /**
   * The pick after a batch: kept while its frame is on the page shown. A batch that selects
   * frames (undo, redo) keeps it when it selects the pick's frame, with the picked elements that
   * still exist.
   */
  #keptPick(onPage: ReadonlySet<string>, options: ApplyOptions): Picked | null {
    const picked = this.#view.picked;
    if (!picked || !onPage.has(picked.frame)) return null;
    if (options.select === undefined) return picked;
    if (!options.select.includes(picked.frame)) return null;
    const there = this.mirror.frameTreeMap(picked.frame);
    const elements = picked.elements.filter((e) => there.has(e));
    if (elements.length === 0) return null;
    return elements.length === picked.elements.length ? picked : { ...picked, elements };
  }

  #syncMirror(source: AppliedSource): void {
    if (source === 'reload') {
      this.#deltaSynced = false;
      this.mirror.syncAll(this.#canvas);
      return;
    }
    if (this.#deltaSynced) {
      this.#deltaSynced = false;
      return;
    }
    const delta = this.#canvas.consumeEditorDelta();
    if (delta) this.mirror.applyDelta(delta);
    else this.mirror.syncAll(this.#canvas);
  }

  #after(event: AppliedEvent, options: ApplyOptions = {}, synced = false): void {
    if (!synced) this.#syncMirror(event.source);
    const pages = this.mirror.pages;
    let page = options.page ?? this.#view.page;
    if (!this.mirror.pageById.has(page)) page = pages[0]?.id ?? page;
    if (page !== this.#view.page) this.#rememberCamera();
    const onPage = this.mirror.framesOnPage(page);
    const ids = new Set(onPage.map((f) => f.id));
    const filtered = (
      options.select ?? (page === this.#view.page ? this.#view.selection : [])
    ).filter((f) => ids.has(f));
    const sameSelection =
      filtered.length === this.#view.selection.length &&
      filtered.every((f, i) => f === this.#view.selection[i]);
    const selection = sameSelection ? this.#view.selection : filtered;
    const picked = this.#keptPick(ids, options);
    const camera =
      page !== this.#view.page ? (this.#cameras.get(page) ?? this.fitPage?.(page)) : undefined;
    this.#set({
      page,
      selection,
      picked,
      ...(camera && { camera }),
      generation: this.#view.generation + 1,
      canUndo: this.#canUndo(),
      canRedo: this.#history.canRedo,
    });
    for (const listener of this.#appliedListeners) listener(event);
    const unsaved = options.undo === false && this.viewing;
    if (event.source !== 'reload' && event.source !== 'follow' && !unsaved)
      this.#options.changed?.();
  }

  /**
   * Applies a batch of the workbook's log (CHANGE-LOG-004): another page's change, or an own
   * change taken back or applied again over others'. No undo step; nothing is committed.
   * Refused, throws and nothing changes.
   */
  follow(ops: Op[], context: Parameters<Canvas['apply']>[1]): Applied {
    this.#deltaSynced = false;
    const applied = this.#canvas.apply(ops, context);
    this.#after({ applied, source: 'follow', batches: [ops] });
    return applied;
  }

  /** Forgets the undo and redo steps: what they would put back no longer fits (an own change
   * was dropped, or applied again over others' changes with another reverse). */
  forgetHistory(): void {
    this.#history.clear();
    this.#set({ canUndo: false, canRedo: false });
  }

  // Undo and redo.

  #canUndo(): boolean {
    return this.#history.canUndo || (this.#options.added?.canUndo() ?? false);
  }

  /**
   * Lets every frame's pending work land (CANVAS-EDIT-045): before undo and redo, and before the
   * tab closes. What a settler can do at once it does before this returns its promise.
   */
  async settle(): Promise<void> {
    await Promise.all([...this.#settlers].map((s) => s().catch(() => undefined)));
  }

  async undo(): Promise<void> {
    await this.#step('undo');
  }

  async redo(): Promise<void> {
    await this.#step('redo');
  }

  async #step(kind: 'undo' | 'redo'): Promise<void> {
    if (this.viewing || this.#busy) return;
    this.#busy = true;
    try {
      await this.settle();
      const step = kind === 'undo' ? this.#history.takeUndo() : this.#history.takeRedo();
      if (!step) {
        if (kind === 'undo') await this.#options.added?.undo();
        return;
      }
      // Undo and redo are changes too: each batch a part of one (CHANGE-LOG-002).
      const change = this.#options.log?.begin();
      const context = this.#context({}, change);
      this.#canvas.beginUnit();
      this.#deltaSynced = false;
      let combined: Applied;
      const batches = step.reverses.toReversed();
      const logged: { ops: Op[]; reverse: Op[] }[] = [];
      try {
        for (const reverse of batches)
          logged.push({ ops: reverse, reverse: this.#canvas.apply(reverse, context).reverse });
        combined = this.#canvas.commitUnit();
        if (change) this.#options.log?.record({ ...change, author: context.author }, logged);
      } catch {
        this.#canvas.rollbackUnit();
        // Rolling back puts the reverses back, and the frames' revisions count on with no delta.
        this.mirror.syncAll(this.#canvas);
        this.#options.report?.(UNDO_REFUSED);
        this.#set({ canUndo: this.#canUndo(), canRedo: this.#history.canRedo });
        return;
      }
      const back: Step = {
        reverses: [combined.reverse],
        key: undefined,
        last: context.at,
        changes: combined.changes,
      };
      if (kind === 'undo') this.#history.pushRedo(back);
      else this.#history.pushUndo(back);
      // CANVAS-STAGE-034: show the page the step changed, with the frames it changed selected.
      this.#syncMirror(kind);
      const { page, frames } = this.#shownBy(combined.changes);
      this.#after({ applied: combined, source: kind, batches }, { page, select: frames }, true);
    } finally {
      this.#busy = false;
    }
  }

  #shownBy(changes: Change[]): { page: string | undefined; frames: string[] } {
    const page = changes
      .map((c) => c.page)
      .find((p) => p !== undefined && this.mirror.pageById.has(p));
    if (page === undefined) return { page: undefined, frames: [...this.#view.selection] };
    const onPage = new Set(this.mirror.framesOnPage(page).map((f) => f.id));
    const frames = [...new Set(changes.map((c) => c.frame))].filter(
      (f): f is string => f !== undefined && onPage.has(f),
    );
    return { page, frames };
  }

  /**
   * Replaces the canvas with the one storage holds (another browser tab saved it,
   * CANVAS-IO-001): keeps the shown page, camera and the selection that still exists, and
   * clears the undo history (CANVAS-STAGE-034).
   */
  #attachCanvas(canvas: Canvas): void {
    canvas.setDeltaListener((delta) => {
      this.mirror.applyDelta(delta);
      this.#deltaSynced = true;
    });
  }

  /** The libraries last given (`setLibraries`): the engine keeps none in its file. */
  #libraries: { libraries: Library[]; assets: LibraryAsset[] } | undefined;

  reload(canvas: Canvas): void {
    const old = this.#canvas;
    old.setDeltaListener(undefined);
    // A canvas read again from storage has no libraries: those this one was given go on.
    if (this.#libraries) canvas.setLibraries(this.#libraries.libraries, this.#libraries.assets);
    this.#canvas = canvas;
    this.#attachCanvas(canvas);
    this.#history.clear();
    this.#after({ applied: undefined, source: 'reload' });
    old.free();
  }

  /** Called once when the session is disposed (the frame host lets go of the window). */
  onDispose(listener: () => void): () => void {
    this.#disposers.add(listener);
    return () => this.#disposers.delete(listener);
  }

  /** Frees the engine handle, after telling what hangs on the session. `keepCanvas`: the
   * handle is someone else's to free (the workbook's session still has it, or freed it). */
  dispose({ keepCanvas = false }: { keepCanvas?: boolean } = {}): void {
    if (this.#disposed) return;
    for (const listener of this.#disposers) listener();
    this.#disposed = true;
    this.#disposers.clear();
    this.#listeners.clear();
    this.#cameraListeners.clear();
    this.#appliedListeners.clear();
    this.#filledListeners.clear();
    this.#settlers.clear();
    this.#canvas.setDeltaListener(undefined);
    if (!keepCanvas) this.#canvas.free();
  }
}

const asBatch = (ops: Op | Op[]): Op[] => (Array.isArray(ops) ? ops : [ops]);

function createViewReader<T>() {
  let cache: { session: CanvasSession; view: CanvasView; value: T } | undefined;
  return (
    session: CanvasSession,
    select: (view: CanvasView) => T,
    equal: (a: T, b: T) => boolean,
  ): T => {
    const view = session.getView();
    if (cache !== undefined && cache.session === session && cache.view === view) {
      return cache.value;
    }
    const value = select(view);
    if (cache !== undefined && cache.session === session && equal(cache.value, value)) {
      cache = { session, view, value: cache.value };
      return cache.value;
    }
    cache = { session, view, value };
    return value;
  };
}

/** Reads part of the session's view; re-renders only when that part changes. */
export function useCanvasView<T>(
  session: CanvasSession,
  select: (view: CanvasView) => T,
  equal: (a: T, b: T) => boolean = Object.is,
): T {
  const [read] = useState(() => createViewReader<T>());
  return useSyncExternalStore(session.subscribe, () => read(session, select, equal));
}

/**
 * The view without the camera; re-renders on every change except panning and zooming. What
 * draws with the camera reads it with `useCanvasCamera`.
 */
export function useCanvasSession(session: CanvasSession): SettledView {
  return useSyncExternalStore(session.subscribe, session.getSettledView);
}

/** The camera; re-renders on every pan and zoom. */
export function useCanvasCamera(session: CanvasSession): Camera {
  return useCanvasView(session, selectCamera);
}

const selectCamera = (view: CanvasView) => view.camera;
