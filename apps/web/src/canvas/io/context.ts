// What the file features need from the tab around a canvas session that the session does not
// hold: the tab's name (zip and PDF names, CANVAS-IO-003, -006) and the `@font-face` rules of
// the Google Fonts it uses (CANVAS-IO-007). The shell sets them when it opens a session.

import type { CanvasSession } from '../session.ts';
import type { ExportSource } from './frameImage.ts';

export type IoContext = {
  /** The canvas tab's name. */
  tabName: () => string;
  /** `@font-face` rules for families the browser draws, as the frame host gives `renderFrame`. */
  fontFaces?: (() => string | undefined) | undefined;
  /** The stage's centre as a design point of the shown page (where pastes and picks land). */
  stageCenter?: (() => { x: number; y: number }) | undefined;
};

const contexts = new WeakMap<CanvasSession, IoContext>();

export function setIoContext(session: CanvasSession, context: IoContext) {
  contexts.set(session, context);
}

export function tabName(session: CanvasSession): string {
  return contexts.get(session)?.tabName() ?? 'Canvas';
}

export function exportSource(session: CanvasSession): ExportSource {
  return { canvas: session.canvas, fontFaces: contexts.get(session)?.fontFaces?.() };
}

/** The stage's centre in design px; without the shell's answer, the window's centre. */
export function stageCenter(session: CanvasSession): { x: number; y: number } {
  const own = contexts.get(session)?.stageCenter?.();
  if (own) return own;
  const { x, y, zoom } = session.view.camera;
  const width = globalThis.innerWidth ?? 1280;
  const height = globalThis.innerHeight ?? 800;
  return { x: (width / 2 - x) / zoom, y: (height / 2 - y) / zoom };
}
