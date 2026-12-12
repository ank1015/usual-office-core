// An HTML tab's page shown as a browser shows it (HTML-VIEW-001): the page's one frame fills the
// stage at Desktop width, or is 768 or 390 px wide and centred, and is as tall as the stage. The
// iframe is the page's window, so the page scrolls inside it and `100vh` is the stage's height.
// The camera is pinned: the person scrolls the page, not the stage.
import { useSyncExternalStore } from 'react';

import { setFocusView } from '../../doc/focusView.ts';
import type { Camera, CanvasSession, ToolId } from '../session.ts';

export type PageWidth = 'desktop' | 'tablet' | 'phone';

/** The widths Tablet and Phone show the page at. */
export const DEVICE_WIDTH: Record<Exclude<PageWidth, 'desktop'>, number> = {
  tablet: 768,
  phone: 390,
};

export const MIN_ZOOM = 0.25;
export const MAX_ZOOM = 4;
/** Browser-like zoom steps (⌘+ and ⌘−). */
const STEPS = [0.25, 0.33, 0.5, 0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4];

export type PageViewState = { width: PageWidth; zoom: number; presenting: boolean };

export class PageView {
  readonly session: CanvasSession;
  #state: PageViewState = { width: 'desktop', zoom: 1, presenting: false };
  /** The tool before Present, chosen again after it. */
  #before: ToolId = 'select';
  #area = { width: 0, height: 0 };
  /** The rulers' band at the stage's top and left, which the page sits inside. */
  #inset = 0;
  #listeners = new Set<() => void>();

  constructor(session: CanvasSession) {
    this.session = session;
  }

  get state(): PageViewState {
    return this.#state;
  }

  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };

  getState = (): PageViewState => this.#state;

  #set(next: Partial<PageViewState>): void {
    this.#state = { ...this.#state, ...next };
    for (const listener of this.#listeners) listener();
    this.layout();
  }

  setWidth(width: PageWidth): void {
    if (width !== this.#state.width) this.#set({ width });
  }

  setZoom(zoom: number): void {
    const z = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Math.round(zoom * 100) / 100));
    if (z !== this.#state.zoom) this.#set({ zoom: z });
  }

  zoomIn(): void {
    this.setZoom(STEPS.find((s) => s > this.#state.zoom + 1e-9) ?? MAX_ZOOM);
  }

  zoomOut(): void {
    this.setZoom(STEPS.findLast((s) => s < this.#state.zoom - 1e-9) ?? MIN_ZOOM);
  }

  /**
   * Present (HTML-VIEW-004): the page alone over the window (Full Screen), in Interact mode. The
   * same page shows, so its scripts' state stays.
   */
  present(): void {
    if (this.#state.presenting) return;
    this.#before = this.session.view.tool;
    this.session.setTool('interact');
    this.#set({ presenting: true });
    setFocusView(true, this.session.editor);
  }

  /** Leaves Present: Full Screen off, and the tool from before. */
  endPresent(): void {
    if (!this.#state.presenting) return;
    this.#set({ presenting: false });
    setFocusView(false, this.session.editor);
    this.session.setTool(this.#before === 'interact' ? 'select' : this.#before);
  }

  /** The stage's size in screen px, as it changes, and the rulers' band inside it. */
  setArea(width: number, height: number, inset = 0): void {
    const area = { width: Math.max(0, width - inset), height: Math.max(0, height - inset) };
    if (
      area.width === this.#area.width &&
      area.height === this.#area.height &&
      inset === this.#inset
    )
      return;
    this.#area = area;
    this.#inset = inset;
    this.layout();
  }

  /** The page's window, in page px: its width and height. */
  viewport(): { width: number; height: number } {
    const { width, zoom } = this.#state;
    const area = this.#area;
    const w = width === 'desktop' ? area.width / zoom : DEVICE_WIDTH[width];
    return {
      width: Math.max(1, Math.round(w)),
      height: Math.max(1, Math.round(area.height / zoom)),
    };
  }

  /** Where the page sits: at the stage's left at Desktop, else centred. */
  camera(): Camera {
    const { width, zoom } = this.#state;
    const shown = this.viewport().width * zoom;
    const x = width === 'desktop' ? 0 : Math.max(0, Math.round((this.#area.width - shown) / 2));
    return { x: x + this.#inset, y: this.#inset, zoom };
  }

  /** Draws the frame at the window's size and pins the camera. */
  layout(): void {
    if (this.#area.width === 0 || this.#area.height === 0) return;
    const camera = this.camera();
    this.session.cameraLock = () => camera;
    this.session.mirror.setDisplaySize(this.viewport());
    this.session.setCamera(camera);
  }
}

/** An HTML tab's one frame; none in a canvas. */
export function pageFrameOf(session: CanvasSession): string | undefined {
  return session.page ? session.mirror.framesOnPage(session.view.page)[0]?.id : undefined;
}

/** Kept on the session itself, so a module loaded again (hot reload) finds the same view. */
const VIEW = Symbol.for('usual-office.pageView');

/** The page view of an HTML tab's session. */
export function pageViewOf(session: CanvasSession): PageView {
  const held = session as CanvasSession & { [VIEW]?: PageView };
  return (held[VIEW] ??= new PageView(session));
}

export function usePageView(session: CanvasSession): PageViewState {
  const view = pageViewOf(session);
  return useSyncExternalStore(view.subscribe, view.getState);
}
