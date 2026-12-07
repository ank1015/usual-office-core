// What a press on the stage does (CANVAS-STAGE-005, -007, -010, -011, -013, -015…017): each
// gesture follows the pointer on the window, shows its preview in the stage's overlay, and
// applies one batch on release. Escape, or a lost pointer, cancels without applying.
import type { FrameEntry, Op } from '@usual-office/core/canvas';

import type { FramePreview } from '../frames/FrameLayer.tsx';
import { revisionsOf, type Camera, type CanvasSession } from '../session.ts';
import { fit, pinchCamera, toDesign, type Box, type Point } from './camera.ts';
import type { StageController } from './controller.ts';
import { newId, pageFrames } from './frames.ts';
import {
  boxOf,
  meets,
  resizeBox,
  resizeTurned,
  rotateTo,
  shownBox,
  snapMove,
  type Grip,
  type SnapTargets,
} from './geometry.ts';

/** Screen px a pointer moves before a press becomes a drag. */
export const DRAG_PX = 3;
/** Snapping reaches this many screen px (CANVAS-STAGE-018). */
export const SNAP_PX = 8;

type Follow = {
  move: (e: PointerEvent) => void;
  up: (e: PointerEvent) => void;
  cancel: () => void;
  /** Keys while the gesture runs (⌥ for copying); return true to take the key. */
  key?: (e: KeyboardEvent) => boolean;
};

/** Follows the pointer until release; Escape, a cancelled pointer or a lost window cancels. */
export function follow(pointer: number, handlers: Follow): () => void {
  let done = false;
  const end = () => {
    done = true;
    window.removeEventListener('pointermove', move, true);
    window.removeEventListener('pointerup', up, true);
    window.removeEventListener('pointercancel', cancel, true);
    window.removeEventListener('keydown', key, true);
    window.removeEventListener('keyup', key, true);
    window.removeEventListener('blur', cancel);
  };
  const move = (e: PointerEvent) => {
    if (e.pointerId === pointer && !done) handlers.move(e);
  };
  const up = (e: PointerEvent) => {
    if (e.pointerId !== pointer || done) return;
    end();
    handlers.up(e);
  };
  const cancel = () => {
    if (done) return;
    end();
    handlers.cancel();
  };
  const key = (e: KeyboardEvent) => {
    if (done) return;
    if (e.type === 'keydown' && e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      cancel();
      return;
    }
    if (handlers.key?.(e)) {
      e.preventDefault();
      e.stopPropagation();
    }
  };
  window.addEventListener('pointermove', move, true);
  window.addEventListener('pointerup', up, true);
  window.addEventListener('pointercancel', cancel, true);
  window.addEventListener('keydown', key, true);
  window.addEventListener('keyup', key, true);
  window.addEventListener('blur', cancel);
  return cancel;
}

/** The design point under a client point. */
export function designAt(stage: StageController, e: { clientX: number; clientY: number }): Point {
  return toDesign(stage.session.view.camera, stage.toStage(e));
}

/** What moving or resizing frames snaps to: the other visible frames, and guides with rulers. */
export function snapTargets(stage: StageController, leave: ReadonlySet<string>): SnapTargets {
  const session = stage.session;
  const boxes = pageFrames(session)
    .filter((f) => !f.hidden && !leave.has(f.id))
    .map((f) => shownBox(f));
  if (!stage.rulers) return { boxes, vertical: [], horizontal: [] };
  const guides = session.mirror.guidesOnPage(session.view.page);
  return {
    boxes,
    vertical: guides.filter((g) => g.axis === 'vertical').map((g) => g.at),
    horizontal: guides.filter((g) => g.axis === 'horizontal').map((g) => g.at),
  };
}

const previewOf = (f: FrameEntry, change: Partial<FramePreview> = {}): FramePreview => ({
  x: f.x,
  y: f.y,
  width: f.width,
  height: f.height,
  rotation: f.rotation,
  ...change,
});

// Panning (CANVAS-STAGE-005).

export function pan(stage: StageController, e: PointerEvent): void {
  stage.land();
  const start = { x: e.clientX, y: e.clientY };
  const camera = stage.session.view.camera;
  stage.setOverlay({ panning: true });
  follow(e.pointerId, {
    move: (m) =>
      stage.session.setCamera({
        ...camera,
        x: camera.x + m.clientX - start.x,
        y: camera.y + m.clientY - start.y,
      }),
    up: () => stage.setOverlay({ panning: false }),
    cancel: () => stage.setOverlay({ panning: false }),
  });
}

// Two fingers (CANVAS-STAGE-005).

/**
 * Watches the touches on the stage: a second finger cancels what the first began and pinches
 * about the two fingers' midpoint, panning as it moves, until either lifts. Returns the detach.
 */
export function watchTouches(stage: StageController, element: HTMLElement): () => void {
  const touches = new Map<number, Point>();
  let pinch: { ids: [number, number]; from: [Point, Point]; camera: Camera } | undefined;
  const at = (e: PointerEvent) => stage.toStage(e);
  const down = (e: PointerEvent) => {
    if (e.pointerType !== 'touch') return;
    touches.set(e.pointerId, at(e));
    if (touches.size !== 2 || pinch) return;
    e.preventDefault();
    e.stopPropagation();
    const [[first, a], [second, b]] = [...touches] as [[number, Point], [number, Point]];
    // The first finger's gesture (a pan, a marquee, a move) ends as if cancelled.
    window.dispatchEvent(new PointerEvent('pointercancel', { pointerId: first }));
    stage.land();
    pinch = { ids: [first, second], from: [a, b], camera: stage.session.view.camera };
  };
  const move = (e: PointerEvent) => {
    if (!touches.has(e.pointerId)) return;
    touches.set(e.pointerId, at(e));
    if (!pinch) return;
    const a = touches.get(pinch.ids[0]),
      b = touches.get(pinch.ids[1]);
    if (a && b) stage.session.setCamera(pinchCamera(pinch.camera, pinch.from, [a, b]));
  };
  const up = (e: PointerEvent) => {
    // The cancel sent to the first finger's gesture leaves the finger down.
    if (!e.isTrusted || !touches.delete(e.pointerId)) return;
    if (pinch?.ids.includes(e.pointerId)) pinch = undefined;
  };
  element.addEventListener('pointerdown', down, true);
  window.addEventListener('pointermove', move, true);
  window.addEventListener('pointerup', up, true);
  window.addEventListener('pointercancel', up, true);
  return () => {
    element.removeEventListener('pointerdown', down, true);
    window.removeEventListener('pointermove', move, true);
    window.removeEventListener('pointerup', up, true);
    window.removeEventListener('pointercancel', up, true);
  };
}

// The Zoom tool (Z held, CANVAS-STAGE-005).

export function zoomTool(stage: StageController, e: PointerEvent): void {
  const from = designAt(stage, e);
  const start = { x: e.clientX, y: e.clientY };
  let dragging = false;
  const out = e.altKey;
  follow(e.pointerId, {
    move: (m) => {
      if (!dragging && Math.abs(m.clientX - start.x) + Math.abs(m.clientY - start.y) < 4) return;
      dragging = true;
      stage.setOverlay({ zoomBox: boxOf(from, designAt(stage, m)) });
    },
    up: (u) => {
      stage.setOverlay({ zoomBox: undefined });
      if (!dragging) {
        stage.zoomBy(out ? 0.5 : 2, stage.toStage(u));
        return;
      }
      const box = boxOf(from, designAt(stage, u));
      if (box.width > 0 && box.height > 0) stage.set(fit(box, stage.area(), 16, 0));
    },
    cancel: () => stage.setOverlay({ zoomBox: undefined }),
  });
}

// The marquee (CANVAS-STAGE-011).

export function marquee(stage: StageController, e: PointerEvent): void {
  const session = stage.session;
  const from = designAt(stage, e);
  const start = { x: e.clientX, y: e.clientY };
  const before = [...session.view.selection];
  const adding = e.shiftKey;
  let dragging = false;
  follow(e.pointerId, {
    move: (m) => {
      if (!dragging && Math.abs(m.clientX - start.x) + Math.abs(m.clientY - start.y) < DRAG_PX)
        return;
      dragging = true;
      const box = boxOf(from, designAt(stage, m));
      stage.setOverlay({ marquee: box });
      const met = pageFrames(session)
        .filter((f) => !f.hidden && !f.locked && meets(shownBox(f), box))
        .map((f) => f.id);
      session.select(adding ? [...before, ...met] : met);
    },
    up: () => {
      stage.setOverlay({ marquee: undefined });
      // A click on the ground clears the selection.
      if (!dragging) session.select([]);
    },
    cancel: () => {
      stage.setOverlay({ marquee: undefined });
      session.select(before);
    },
  });
}

// Moving and ⌥-drag duplicating (CANVAS-STAGE-013, -017).

export function moveFrames(stage: StageController, e: PointerEvent, lead: FrameEntry): void {
  const session = stage.session;
  const start = { x: e.clientX, y: e.clientY };
  const zoom = session.view.camera.zoom;
  const ids = new Set(session.view.selection);
  const selected = pageFrames(session).filter((f) => ids.has(f.id));
  const targets = snapTargets(stage, ids);
  let dragging = false;
  let copying = e.altKey;
  let delta = { x: 0, y: 0 };
  // Locked frames are copied, never moved.
  const moving = () => selected.filter((f) => copying || !f.locked);
  const show = (lines?: ReturnType<typeof snapMove>['lines']) => {
    const preview = new Map<string, FramePreview>();
    for (const f of moving())
      preview.set(f.id, previewOf(f, { x: f.x + delta.x, y: f.y + delta.y }));
    stage.setOverlay({
      preview,
      ghosts: copying ? moving() : undefined,
      copying,
      ...(lines !== undefined ? { lines } : {}),
    });
  };
  const at = (m: PointerEvent) => {
    const dx = (m.clientX - start.x) / zoom,
      dy = (m.clientY - start.y) / zoom;
    const box = shownBox(lead);
    let x = lead.x + dx,
      y = lead.y + dy;
    let lines: ReturnType<typeof snapMove>['lines'] = [];
    // Ctrl (on a Mac too) moves without snapping.
    if (!m.ctrlKey) {
      const snapped = snapMove({ ...box, x: box.x + dx, y: box.y + dy }, targets, SNAP_PX / zoom);
      x += snapped.dx;
      y += snapped.dy;
      lines = snapped.lines;
    }
    delta = { x: Math.round(x) - lead.x, y: Math.round(y) - lead.y };
    show(lines);
  };
  let last: PointerEvent | undefined;
  follow(e.pointerId, {
    move: (m) => {
      last = m;
      if (!dragging && Math.abs(m.clientX - start.x) + Math.abs(m.clientY - start.y) < DRAG_PX)
        return;
      dragging = true;
      at(m);
    },
    key: (k) => {
      if (k.key !== 'Alt' || !dragging) return false;
      copying = k.type === 'keydown';
      if (last) at(last);
      return true;
    },
    up: (u) => {
      stage.setOverlay(null);
      if (!dragging || (delta.x === 0 && delta.y === 0 && !u.altKey)) return;
      copying = u.altKey;
      const frames = moving();
      if (frames.length === 0) return;
      if (copying) {
        const copies = frames.map((f) => ({
          frame: f.id,
          id: newId('f'),
          x: f.x + delta.x,
          y: f.y + delta.y,
        }));
        session.apply(
          { type: 'duplicateFrames', frames: copies },
          { select: copies.map((c) => c.id), ifRevision: revisionsOf(frames) },
        );
        return;
      }
      session.apply(
        frames.map((f): Op => ({
          type: 'updateFrame',
          frame: f.id,
          x: f.x + delta.x,
          y: f.y + delta.y,
        })),
        { ifRevision: revisionsOf(frames) },
      );
    },
    cancel: () => stage.setOverlay(null),
  });
}

// Resizing (CANVAS-STAGE-015).

export function resizeFrame(
  stage: StageController,
  e: PointerEvent,
  frame: FrameEntry,
  grip: Grip,
): void {
  const session = stage.session;
  const start = { x: e.clientX, y: e.clientY };
  const zoom = session.view.camera.zoom;
  const targets = snapTargets(stage, new Set([frame.id]));
  let box: Box = frame;
  follow(e.pointerId, {
    move: (m) => {
      const dx = (m.clientX - start.x) / zoom,
        dy = (m.clientY - start.y) / zoom;
      const options = { shift: m.shiftKey, alt: m.altKey };
      let lines: ReturnType<typeof resizeBox>['lines'] = [];
      if (frame.rotation) box = resizeTurned(frame, frame.rotation, grip, dx, dy, options);
      else {
        // Ctrl or ⌥ drops snapping.
        const snap = m.ctrlKey || m.altKey ? undefined : { targets, threshold: SNAP_PX / zoom };
        const result = resizeBox(frame, grip, dx, dy, { ...options, snap });
        box = result.box;
        lines = result.lines;
      }
      stage.setOverlay({ preview: new Map([[frame.id, previewOf(frame, box)]]), lines });
    },
    up: () => {
      stage.setOverlay(null);
      if (
        box.x === frame.x &&
        box.y === frame.y &&
        box.width === frame.width &&
        box.height === frame.height
      )
        return;
      session.apply(
        {
          type: 'updateFrame',
          frame: frame.id,
          x: box.x,
          y: box.y,
          width: box.width,
          height: box.height,
        },
        { ifRevision: revisionsOf([frame]) },
      );
    },
    cancel: () => stage.setOverlay(null),
  });
}

// Rotating (CANVAS-STAGE-016).

export function rotateFrame(stage: StageController, e: PointerEvent, frame: FrameEntry): void {
  const session = stage.session;
  const centre = { x: frame.x + frame.width / 2, y: frame.y + frame.height / 2 };
  const from = designAt(stage, e);
  let rotation = frame.rotation;
  follow(e.pointerId, {
    move: (m) => {
      rotation = rotateTo(frame.rotation, centre, from, designAt(stage, m), m.shiftKey);
      stage.setOverlay({ preview: new Map([[frame.id, previewOf(frame, { rotation })]]) });
    },
    up: () => {
      stage.setOverlay(null);
      if (rotation !== frame.rotation)
        session.apply(
          { type: 'updateFrame', frame: frame.id, rotation },
          { ifRevision: revisionsOf([frame]) },
        );
    },
    cancel: () => stage.setOverlay(null),
  });
}

/** The selection after a press on a frame (CANVAS-STAGE-010): alone, or ⇧ toggles it. */
export function pressSelect(session: CanvasSession, frame: string, shift: boolean): boolean {
  const selection = session.view.selection;
  const selected = selection.includes(frame);
  if (shift) {
    session.select(selected ? selection.filter((f) => f !== frame) : [...selection, frame]);
    return !selected;
  }
  if (!selected) session.select([frame]);
  return true;
}
