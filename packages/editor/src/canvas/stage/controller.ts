// The stage of a session (CANVAS-STAGE-003…005): its area on screen, and the camera commands
// that need it (zooming about the centre, fitting, flying). One per session; the Stage element
// attaches itself.
import type { FrameEntry } from '@usual-office/core/canvas';
import { useState, useSyncExternalStore } from 'react';

import type { FramePreview } from '../frames/FrameLayer.tsx';
import { pageViewOf } from '../page/pageView.ts';
import type { CanvasSession, Camera } from '../session.ts';
import {
  between,
  centre,
  easeInOut,
  enterCamera,
  fit,
  fitBoxOf,
  unionBox,
  zoomAbout,
  type Box,
  type Point,
} from './camera.ts';
import type { Anchor } from './drawing.ts';
import type { SnapLine } from './geometry.ts';
import { RULER_SIZE } from './rulerTicks.ts';
import { listenInShadow } from '../../shadow.ts';

/** A measured distance (CANVAS-STAGE-021), in design px; `dashed` is an edge's extension. */
export type MeasureLine = {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  length?: number;
  dashed?: boolean;
};

/** What a gesture shows over the stage before anything is applied. */
export type Overlay = {
  /** Frames shown moved, resized or turned. */
  preview?: ReadonlyMap<string, FramePreview> | undefined;
  /** Where ⌥-dragged frames' copies leave their originals. */
  ghosts?: readonly FrameEntry[] | undefined;
  lines?: readonly SnapLine[] | undefined;
  /** The marquee, the box being drawn, or the Zoom tool's box, in design px. */
  marquee?: Box | undefined;
  draw?: { box: Box; ellipse: boolean } | undefined;
  zoomBox?: Box | undefined;
  /** A ruler guide being dragged out or moved. */
  guide?: { axis: 'vertical' | 'horizontal'; at: number; id?: string | undefined } | undefined;
  measure?: readonly MeasureLine[] | undefined;
  /** The frame under the pointer. */
  hover?: string | undefined;
  /**
   * The frame whose element under the pointer is outlined (CANVAS-EDIT sets it): the frame's own
   * hover outline is not drawn.
   */
  inside?: string | undefined;
  /** A pan by hand is under way (the closed hand). */
  panning?: boolean | undefined;
  /** ⌥ held while dragging frames (the doubled cursor). */
  copying?: boolean | undefined;
  /** The bare page's text box being typed in (CANVAS-STAGE-008). */
  text?: { box: Box } | undefined;
  /** A frame whose label is being renamed (the frame menu's Rename). */
  rename?: string | undefined;
  /** The page's background being picked, shown and not applied (CANVAS-STAGE-027). */
  background?: string | undefined;
  /** The pen's draft path (CANVAS-STAGE-009). */
  pen?: { anchors: readonly Anchor[]; cursor?: Point | undefined } | undefined;
  /** Bumped only when `pickedBox()` actually changes geometry. */
  pickedTick?: number | undefined;
};

/** Zoom to Fit's and the frames' fit limits (CANVAS-STAGE-004). */
export const FIT_MAX = 1.25;
export const SELECTION_MAX = 16;
const FLY_MS = 700;

/** The stage's foot the toolbar takes: 12 px below it, 50 px of bar, 8 px above. */
export const TOOLBAR_CLEARANCE = 70;

// By session: each editor's canvas tab has its own.
const controllers = new WeakMap<CanvasSession, StageController>();

/**
 * Dev only: each session's stage across Vite HMR runs of this module. A stage holds no
 * subscriptions, so the one before is not wired twice; the new one takes over what it knew
 * (first fit done, rulers, the selected guide), so the camera does not jump back to a fit.
 */
const HOT = Symbol.for('uo.canvas.stageControllers');
const hotControllers: WeakMap<CanvasSession, StageController> | undefined = import.meta.hot
  ? (((globalThis as Record<symbol, unknown>)[HOT] ??= new WeakMap()) as WeakMap<
      CanvasSession,
      StageController
    >)
  : undefined;

export function stageOf(session: CanvasSession): StageController {
  let controller = controllers.get(session);
  if (!controller) {
    controllers.set(session, (controller = new StageController(session)));
    const before = hotControllers?.get(session);
    if (before) {
      before.land();
      controller.fittedOnce = before.fittedOnce;
      controller.rulers = before.rulers;
      controller.guide = before.guide;
    }
    hotControllers?.set(session, controller);
  }
  return controller;
}

export class StageController {
  readonly session: CanvasSession;
  /** The stage element, while mounted. */
  element: HTMLElement | null = null;
  /** Whether the rulers take the stage's top and left 20 px. */
  rulers = false;
  /**
   * The picked elements' box on the page in design px, for Zoom to Selection
   * (CANVAS-EDIT sets it); `undefined` uses the selected frames.
   */
  pickedBox: (() => Box | undefined) | undefined;
  #flight = 0;
  #toolbar = false;
  #rect: DOMRect | null = null;
  #overlay: Overlay = {};
  #overlayListeners = new Set<() => void>();
  #lastPickedBox: Box | undefined;
  /**
   * A press on a frame inside the one selected frame or on picked elements: CANVAS-EDIT's code
   * may take it (return true) before the stage selects and moves frames.
   */
  framePress:
    ((press: { frame: FrameEntry; point: Point; event: PointerEvent }) => boolean) | undefined;
  /** Whether the first page shown was fitted (a later mount keeps the camera). */
  fittedOnce = false;
  /** The selected guide (Delete removes it, CANVAS-STAGE-020). */
  guide: string | undefined;

  constructor(session: CanvasSession) {
    this.session = session;
    session.fitPage = (page) => this.enterCamera(page);
  }

  /** Keeps the mounted stage element; the returned function lets it go. */
  attach(element: HTMLElement): () => void {
    this.element = element;
    this.#rect = null;
    const invalidate = () => {
      this.#rect = null;
    };
    const ro = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(invalidate);
    ro?.observe(element);
    if (typeof window !== 'undefined') {
      window.addEventListener('resize', invalidate);
      window.addEventListener('scroll', invalidate, true);
    }
    const unlisten = listenInShadow(element, 'scroll', invalidate, true);
    return () => {
      ro?.disconnect();
      unlisten();
      if (typeof window !== 'undefined') {
        window.removeEventListener('resize', invalidate);
        window.removeEventListener('scroll', invalidate, true);
      }
      if (this.element === element) {
        this.element = null;
        this.#rect = null;
      }
    };
  }

  /** Cached bounding rect of the stage element; invalidated on resize and scroll. */
  rect(): DOMRect | undefined {
    const el = this.element;
    if (!el) return undefined;
    if (this.#rect && (this.#rect.width > 0 || this.#rect.height > 0)) return this.#rect;
    const measured = el.getBoundingClientRect();
    this.#rect = measured;
    return measured;
  }

  /** Fits the page shown the first time a stage mounts (CANVAS-STAGE-003). */
  enterOnce(): void {
    if (this.fittedOnce) return;
    this.fittedOnce = true;
    this.session.setCamera(this.enterCamera(this.session.view.page));
  }

  get overlay(): Overlay {
    return this.#overlay;
  }

  setOverlay(change: Partial<Overlay> | null): void {
    if (change === null) {
      if (Object.keys(this.#overlay).length === 0) return;
      this.#overlay = {};
    } else {
      let dirty = false;
      for (const key of Object.keys(change) as (keyof Overlay)[]) {
        if (!Object.is(this.#overlay[key], change[key])) {
          dirty = true;
          break;
        }
      }
      if (!dirty) return;
      this.#overlay = { ...this.#overlay, ...change };
    }
    for (const listener of this.#overlayListeners) listener();
  }

  subscribeOverlay = (listener: () => void): (() => void) => {
    this.#overlayListeners.add(listener);
    return () => this.#overlayListeners.delete(listener);
  };

  getOverlay = (): Overlay => this.#overlay;

  get text(): Overlay['text'] {
    return this.#overlay.text;
  }

  setText(text: Overlay['text']): void {
    this.setOverlay({ text });
  }

  /** The stage's area for fitting, in stage coordinates (the rulers left out). */
  area(): Box {
    const rect = this.rect();
    const width = rect?.width ?? 1000,
      height = rect?.height ?? 800;
    const r = this.rulers ? RULER_SIZE : 0;
    const foot = this.#toolbar ? TOOLBAR_CLEARANCE : 0;
    return {
      x: r,
      y: r,
      width: Math.max(1, width - r),
      height: Math.max(1, height - r - foot),
    };
  }

  /** Whether the toolbar floats over the stage's foot (not in Full Screen). */
  setToolbar(shown: boolean): void {
    this.#toolbar = shown;
  }

  /** The stage's centre in stage coordinates. */
  centre(): Point {
    const a = this.area();
    return { x: a.x + a.width / 2, y: a.y + a.height / 2 };
  }

  /** The visible frames' boxes of a page, for fitting. */
  pageBox(page = this.session.view.page): Box | undefined {
    const frames = this.session.mirror.framesOnPage(page).filter((f) => !f.hidden);
    return unionBox(frames.map((f) => fitBoxOf(f, !f.standalone)));
  }

  /** The selection's box for fitting: picked elements, else the selected frames. */
  selectionBox(): Box | undefined {
    const view = this.session.view;
    if (view.picked) {
      const picked = this.pickedBox?.();
      if (picked) return picked;
    }
    const ids = new Set(view.selection);
    const frames = this.session.mirror.framesOnPage(view.page).filter((f) => ids.has(f.id));
    return unionBox(frames.map((f) => fitBoxOf(f, !f.standalone)));
  }

  enterCamera(page: string): Camera {
    return enterCamera(this.pageBox(page), this.area());
  }

  set(camera: Camera): void {
    this.land();
    this.session.setCamera(camera);
  }

  /** The picked elements' boxes changed (`pickedBox`): notifies only when geometry changed. */
  pickedMoved(): void {
    const box = this.pickedBox?.();
    const prev = this.#lastPickedBox;
    if (
      prev === box ||
      (prev !== undefined &&
        box !== undefined &&
        prev.x === box.x &&
        prev.y === box.y &&
        prev.width === box.width &&
        prev.height === box.height)
    ) {
      return;
    }
    this.#lastPickedBox = box ? { ...box } : undefined;
    this.setOverlay({ pickedTick: (this.#overlay.pickedTick ?? 0) + 1 });
  }

  /** Stops a flight where it is. */
  land(): void {
    cancelAnimationFrame(this.#flight);
    this.#flight = 0;
  }

  zoomTo(zoom: number, about: Point = this.centre()): void {
    // An HTML tab's page zooms as a browser does (HTML-VIEW-002).
    if (this.session.page) return pageViewOf(this.session).setZoom(zoom);
    this.set(zoomAbout(this.session.view.camera, zoom, about));
  }

  zoomBy(factor: number, about: Point = this.centre()): void {
    if (this.session.page) {
      const view = pageViewOf(this.session);
      return factor > 1 ? view.zoomIn() : view.zoomOut();
    }
    this.zoomTo(this.session.view.camera.zoom * factor, about);
  }

  /** Zoom to Fit (⇧1): the page's visible frames, at most 1.25; an empty page at its origin. */
  zoomToFit(): void {
    this.set(this.fitPageCamera());
  }

  fitPageCamera(): Camera {
    const box = this.pageBox();
    const area = this.area();
    return box ? fit(box, area, FIT_MAX) : { zoom: 1, x: area.x + 80, y: area.y + 80 };
  }

  /** Zoom to Selection (⇧2): at most 16. */
  zoomToSelection(): void {
    const box = this.selectionBox();
    if (box) this.set(fit(box, this.area(), SELECTION_MAX));
  }

  /** Fly-to (CANVAS-STAGE-004): fits the box at most at zoom 1 over 700 ms. */
  flyTo(box: Box, max = 1): void {
    this.flyToCamera(fit(box, this.area(), max));
  }

  /** Centres a box without changing zoom (End and Home). */
  centreOn(box: Box): void {
    this.flyToCamera(centre(this.session.view.camera, box, this.area()), false);
  }

  flyToCamera(target: Camera, animate = true): void {
    this.land();
    const reduced =
      typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;
    const from = this.session.view.camera;
    if (!animate || reduced || !this.element) {
      this.session.setCamera(target);
      return;
    }
    const start = performance.now();
    const page = this.session.view.page;
    const step = (now: number) => {
      // A flight belongs to its page: showing another page ends it.
      if (this.session.view.page !== page) {
        this.#flight = 0;
        return;
      }
      const t = Math.min(1, (now - start) / FLY_MS);
      this.session.setCamera(t >= 1 ? target : between(from, target, easeInOut(t)));
      this.#flight = t >= 1 ? 0 : requestAnimationFrame(step);
    };
    this.#flight = requestAnimationFrame(step);
  }

  /** The stage point (relative to the stage element) of a client point. */
  toStage(client: { clientX: number; clientY: number }): Point {
    const rect = this.rect();
    return { x: client.clientX - (rect?.left ?? 0), y: client.clientY - (rect?.top ?? 0) };
  }
}

function createOverlayReader<T>() {
  let cache: { stage: StageController; overlay: Overlay; value: T } | undefined;
  return (
    stage: StageController,
    select: (overlay: Overlay) => T,
    equal: (a: T, b: T) => boolean,
  ): T => {
    const overlay = stage.getOverlay();
    if (cache !== undefined && cache.stage === stage && cache.overlay === overlay) {
      return cache.value;
    }
    const next = select(overlay);
    if (cache !== undefined && cache.stage === stage && equal(cache.value, next)) {
      cache = { stage, overlay, value: cache.value };
      return cache.value;
    }
    cache = { stage, overlay, value: next };
    return next;
  };
}

/**
 * Selector-based subscription to a slice of `stage.overlay`: re-renders only when the selected
 * value changes under `equal` (default `Object.is`).
 */
export function useStageOverlay<T>(
  stage: StageController,
  select: (overlay: Overlay) => T,
  equal: (a: T, b: T) => boolean = Object.is,
): T {
  const [read] = useState(() => createOverlayReader<T>());
  return useSyncExternalStore(stage.subscribeOverlay, () => read(stage, select, equal));
}
