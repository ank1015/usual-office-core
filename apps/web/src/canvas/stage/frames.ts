// Frame-level reads and batches the stage, the menus and the Layers tab share
// (CANVAS-STAGE-010…017, -022…024). Each command is one batch through `session.apply`.
import type { FrameEntry, Op } from '@usual-office/core/canvas';

import type { CanvasSession } from '../session.ts';
import {
  align,
  distribute,
  pack,
  roundToPixel,
  tidy,
  type AlignKind,
  type DistributeKind,
  type Moved,
  type Placed,
} from './arrange.ts';
import type { Point } from './camera.ts';
import { normalAngle, onFrame, shownBox } from './geometry.ts';

/** A new id for a frame, page or guide: `<prefix>` and 12 random letters and digits. */
export function newId(prefix: string): string {
  const bytes = crypto.getRandomValues(new Uint8Array(12));
  let id = prefix;
  for (const b of bytes) id += '0123456789abcdefghijklmnopqrstuvwxyz'[b % 36];
  return id;
}

/** The shown page's frames, back first. */
export function pageFrames(session: CanvasSession, page = session.view.page): FrameEntry[] {
  return session.mirror.framesOnPage(page).toSorted((a, b) => a.order - b.order);
}

/** The selected frames of the shown page, back first. */
export function selectedFrames(session: CanvasSession): FrameEntry[] {
  const ids = new Set(session.view.selection);
  return pageFrames(session).filter((f) => ids.has(f.id));
}

/** The selected unlocked frames. */
export function movable(session: CanvasSession): FrameEntry[] {
  return selectedFrames(session).filter((f) => !f.locked);
}

/** The frontmost visible frame under a design point; locked ones only when asked. */
export function frameAt(
  session: CanvasSession,
  p: Point,
  options: { locked?: boolean; standalone?: boolean } = {},
): FrameEntry | undefined {
  const frames = pageFrames(session).toReversed();
  return frames.find(
    (f) =>
      !f.hidden &&
      (options.locked || !f.locked) &&
      ((options.standalone ?? true) ? true : !f.standalone) &&
      onFrame(f, p),
  );
}

/** "Frame" or "N Frames", for labels that count (CANVAS-STAGE-024). */
export function counted(verb: string, n: number): string {
  return n > 1 ? `${verb} ${n} Frames` : verb;
}

const placed = (f: FrameEntry): Placed => ({
  id: f.id,
  x: f.x,
  y: f.y,
  width: f.width,
  height: f.height,
});

function applyMoves(session: CanvasSession, moves: Moved[]): void {
  if (moves.length === 0) return;
  session.apply(
    moves.map((m): Op => ({
      type: 'updateFrame',
      frame: m.id,
      x: m.x,
      y: m.y,
      ...(m.width !== undefined && { width: m.width }),
      ...(m.height !== undefined && { height: m.height }),
    })),
  );
}

export function alignFrames(session: CanvasSession, kind: AlignKind): void {
  applyMoves(session, align(movable(session).map(placed), kind));
}

export function distributeFrames(session: CanvasSession, kind: DistributeKind): void {
  applyMoves(session, distribute(movable(session).map(placed), kind));
}

export function tidyFrames(session: CanvasSession): void {
  applyMoves(session, tidy(movable(session).map(placed)));
}

export function packFrames(session: CanvasSession, axis: 'horizontal' | 'vertical'): void {
  applyMoves(session, pack(movable(session).map(placed), axis));
}

export function roundFrames(session: CanvasSession): void {
  applyMoves(session, roundToPixel(movable(session).map(placed)));
}

/** Rotate 90° Left, 90° Right or 180°: each unlocked selected frame about its centre. */
export function rotateFrames(session: CanvasSession, by: number): void {
  const frames = movable(session);
  if (frames.length === 0) return;
  session.apply(
    frames.map((f): Op => ({
      type: 'updateFrame',
      frame: f.id,
      rotation: normalAngle(f.rotation + by),
    })),
  );
}

export function restack(
  session: CanvasSession,
  move: 'front' | 'forward' | 'backward' | 'back',
): void {
  const frames = movable(session).map((f) => f.id);
  if (frames.length > 0) session.apply({ type: 'restackFrames', frames, move });
}

/** Hide or Show (⇧⌘H): all hidden shows them, else hides them all. */
export function toggleHidden(session: CanvasSession, frames = selectedFrames(session)): void {
  if (frames.length === 0) return;
  const hidden = !frames.every((f) => f.hidden);
  session.apply(frames.map((f): Op => ({ type: 'updateFrame', frame: f.id, hidden })));
}

/** Hide Others: the page's other visible frames. */
export function hideOthers(session: CanvasSession): void {
  const ids = new Set(session.view.selection);
  const others = pageFrames(session).filter((f) => !ids.has(f.id) && !f.hidden);
  if (others.length > 0)
    session.apply(others.map((f): Op => ({ type: 'updateFrame', frame: f.id, hidden: true })));
}

/** Lock or Unlock (⇧⌘L): all locked unlocks them, else locks them all. */
export function toggleLocked(session: CanvasSession, frames = selectedFrames(session)): void {
  if (frames.length === 0) return;
  const locked = !frames.every((f) => f.locked);
  session.apply(frames.map((f): Op => ({ type: 'updateFrame', frame: f.id, locked })));
}

/** Delete: each unlocked selected frame. */
export function deleteFrames(session: CanvasSession, frames = movable(session)): void {
  const ids = frames.filter((f) => !f.locked).map((f) => f.id);
  if (ids.length > 0) session.apply(ids.map((frame): Op => ({ type: 'deleteFrame', frame })));
}

/** Duplicate (⌘D): copies 40 px right of and below, selected. */
export function duplicateFrames(session: CanvasSession): void {
  const frames = selectedFrames(session);
  if (frames.length === 0) return;
  const copies = frames.map((f) => ({ frame: f.id, id: newId('f') }));
  session.apply({ type: 'duplicateFrames', frames: copies }, { select: copies.map((c) => c.id) });
}

/** Move to Page ›: the unlocked selected frames, then that page shown with them selected. */
export function moveToPage(session: CanvasSession, page: string): void {
  const frames = movable(session).map((f) => f.id);
  if (frames.length === 0 || page === session.view.page) return;
  session.apply({ type: 'moveFramesToPage', frames, page }, { page, select: frames });
}

/** Select All (⌘A): the page's unlocked visible frames. */
export function selectAll(session: CanvasSession): void {
  session.select(
    pageFrames(session)
      .filter((f) => !f.locked && !f.hidden)
      .map((f) => f.id),
  );
}

/** Select Inverse (⇧⌘A): the unlocked visible frames not selected. */
export function selectInverse(session: CanvasSession): void {
  const ids = new Set(session.view.selection);
  session.select(
    pageFrames(session)
      .filter((f) => !f.locked && !f.hidden && !ids.has(f.id))
      .map((f) => f.id),
  );
}

/** The frames' shown (turned) boxes. */
export function shownBoxes(frames: readonly FrameEntry[]) {
  return frames.map((f) => ({ id: f.id, ...shownBox(f) }));
}
