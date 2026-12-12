// What the file features need from the tab around a canvas session that the session does not
// hold: the tab's name (zip and PDF names, CANVAS-IO-003, -006) and the `@font-face` rules of
// the Google Fonts it uses (CANVAS-IO-007). The shell sets them when it opens a session.

import { frameHost } from '../frames/host.ts';
import type { CanvasSession } from '../session.ts';
import { canvasAddress } from '../shell/address.ts';
import { stageOf } from '../stage/controller.ts';
import type { ExportSource } from './frameImage.ts';

export type IoContext = {
  /** The canvas tab's name. */
  tabName: () => string;
  /** `@font-face` rules for families the browser draws, as the frame host gives `renderFrame`. */
  fontFaces?: (() => string | undefined) | undefined;
  /** The stage's centre as a design point of the shown page (where pastes and picks land). */
  stageCenter?: (() => { x: number; y: number }) | undefined;
};

// By session: each editor's canvas tab has its own.
const contexts = new WeakMap<CanvasSession, IoContext>();

export function setIoContext(session: CanvasSession, context: IoContext) {
  contexts.set(session, context);
}

export function tabName(session: CanvasSession): string {
  return contexts.get(session)?.tabName() ?? 'Canvas';
}

/**
 * What exports draw from: a frame live on the stage answers `uo:snapshot` through its bus
 * (CANVAS-IO-004 step 2); others are drawn in an off-screen frame.
 */
export function exportSource(session: CanvasSession): ExportSource {
  const host = frameHost(session);
  return {
    // Read each time: a reload while an export runs replaces (and frees) the canvas.
    get canvas() {
      return session.canvas;
    },
    fontFaces: contexts.get(session)?.fontFaces?.(),
    live: async (frame, element) => {
      if (!host.mounted().includes(frame)) return null;
      const reply = await host
        .bus(frame)
        .request('uo:snapshot', element === undefined ? {} : { element });
      if (!reply) return null;
      return {
        html: reply.html,
        width: reply.width,
        height: reply.height,
        rect: reply.rect ?? null,
        contentHeight: null,
      };
    },
  };
}

/** The stage's centre in design px; without the shell's answer, the window's centre. */
export function stageCenter(session: CanvasSession): { x: number; y: number } {
  const own = contexts.get(session)?.stageCenter?.();
  if (own) return own;
  const { x, y, zoom } = session.view.camera;
  const stage = stageOf(session);
  // As stage/bare.ts centres pastes: the stage's area, rulers and toolbar left out.
  const area = stage.element
    ? stage.area()
    : { x: 0, y: 0, width: globalThis.innerWidth ?? 1280, height: globalThis.innerHeight ?? 800 };
  return { x: (area.x + area.width / 2 - x) / zoom, y: (area.y + area.height / 2 - y) / zoom };
}

/** The present window's address on a frame (CANVAS-PROTO-019): the tab's with `present`. */
export function presentAddress(session: CanvasSession, frame: string) {
  const href = canvasAddress(session, { frame });
  return `${href}${href.includes('?') ? '&' : '?'}present`;
}
