// The pen (CANVAS-STAGE-009): clicks add anchors, a drag from one sets its mirrored handles (⌥
// breaks them), Shift keeps a segment at 45°, points snap to the path's anchors then to guides
// within 8 screen px, a click on the first anchor closes it. Enter, a double-click or Finish
// Path ends it; Backspace removes the last anchor; Escape drops it.
import type { Box, Point } from './camera.ts';
import type { StageController } from './controller.ts';
import { addStandalone, drawTarget, insertInto, snapToGuides } from './draw.ts';
import { at45, pathBox, pathD, type Anchor } from './drawing.ts';
import { designAt, follow, SNAP_PX } from './gestures.ts';

function anchors(stage: StageController): readonly Anchor[] {
  return stage.overlay.pen?.anchors ?? [];
}

function setAnchors(stage: StageController, next: readonly Anchor[], cursor?: Point): void {
  stage.setOverlay({ pen: { anchors: next, cursor } });
}

/** A point snapped to the draft's own anchors first, then to guides. */
function snapped(stage: StageController, p: Point, e: PointerEvent): Point {
  const reach = SNAP_PX / stage.session.view.camera.zoom;
  const list = anchors(stage);
  let point = p;
  const last = list.at(-1);
  if (e.shiftKey && last) point = at45(last.at, point);
  for (const a of list) if (Math.hypot(a.at.x - point.x, a.at.y - point.y) <= reach) return a.at;
  return snapToGuides(stage, point, e.altKey);
}

/** A press with the pen. */
export function penPress(stage: StageController, e: PointerEvent): void {
  const list = anchors(stage);
  const p = snapped(stage, designAt(stage, e), e);
  const first = list[0];
  if (e.detail >= 2 && list.length > 0) {
    finishPath(stage, false);
    return;
  }
  if (first && list.length >= 2 && p.x === first.at.x && p.y === first.at.y) {
    finishPath(stage, true);
    return;
  }
  const at = { x: Math.round(p.x * 100) / 100, y: Math.round(p.y * 100) / 100 };
  const index = list.length;
  setAnchors(stage, [...list, { at }]);
  follow(e.pointerId, {
    move: (m) => {
      const to = designAt(stage, m);
      if (Math.hypot(to.x - at.x, to.y - at.y) * stage.session.view.camera.zoom < 3) return;
      const out = { x: to.x, y: to.y };
      const mirrored = { x: 2 * at.x - to.x, y: 2 * at.y - to.y };
      const current = [...anchors(stage)];
      const anchor = current[index];
      if (!anchor) return;
      current[index] = { at, out, in: m.altKey ? (anchor.in ?? at) : mirrored };
      setAnchors(stage, current);
    },
    up: () => undefined,
    cancel: () => undefined,
  });
}

/** The pointer moving with the pen: the rubber band to the next point. */
export function penHover(stage: StageController, e: PointerEvent): void {
  if (!stage.overlay.pen) return;
  setAnchors(stage, anchors(stage), snapped(stage, designAt(stage, e), e));
}

/** Backspace: the last anchor goes. */
export function removeLastAnchor(stage: StageController): void {
  const list = anchors(stage);
  if (list.length === 0) return;
  setAnchors(stage, list.slice(0, -1));
}

export function dropPath(stage: StageController): void {
  stage.setOverlay({ pen: undefined });
}

/** Ends the path: one batch, into the frame under its first anchor or on the bare page. */
export function finishPath(stage: StageController, closed: boolean): void {
  const session = stage.session;
  const list = anchors(stage);
  stage.setOverlay({ pen: undefined });
  session.setTool('select');
  const [start] = list;
  if (!start || list.length < 2) return;
  const box: Box = pathBox(list);
  const d = pathD(list, closed, box);
  const path = { d, width: box.width, height: box.height };
  const target = drawTarget(session, start.at);
  if (target) insertInto(session, target, 'path', box, { path });
  else addStandalone(session, 'path', box, { path });
}
