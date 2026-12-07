// The drawing tools on the stage (CANVAS-STAGE-008, -009): a box dragged or clicked becomes one
// batch: an element inserted into the target frame, or a standalone frame on the bare page.
import type { FrameEntry, Op } from '@usual-office/core/canvas';

import { frameHost } from '../frames/host.ts';
import type { CanvasSession, ToolId } from '../session.ts';
import type { Box, Point } from './camera.ts';
import type { StageController } from './controller.ts';
import {
  DEFAULT_SIZE,
  DRAW_NAMES,
  FRAME_SOURCE,
  drawingMarkup,
  drawnBox,
  intoFrame,
  shellHtml,
  type DrawKind,
  type DrawOptions,
} from './drawing.ts';
import { frameAt, newId, pageFrames } from './frames.ts';
import { designAt, follow, SNAP_PX } from './gestures.ts';

/** Whether the shown page is dark (CANVAS-MODEL-005): shapes then use the light ink. */
export function darkPage(session: CanvasSession): boolean {
  return session.canvas.pages().find((p) => p.id === session.view.page)?.tone === 'dark';
}

/** A point snapped to ruler guides (drawing snaps to guides only, CANVAS-STAGE-018). */
export function snapToGuides(stage: StageController, p: Point, off: boolean): Point {
  if (off || !stage.rulers) return p;
  const session = stage.session;
  const reach = SNAP_PX / session.view.camera.zoom;
  let { x, y } = p;
  let bx = reach,
    by = reach;
  for (const g of session.canvas.guides(session.view.page)) {
    const d = g.axis === 'vertical' ? Math.abs(g.at - p.x) : Math.abs(g.at - p.y);
    if (g.axis === 'vertical' && d <= bx) {
      bx = d;
      x = g.at;
    }
    if (g.axis === 'horizontal' && d <= by) {
      by = d;
      y = g.at;
    }
  }
  return { x, y };
}

/**
 * The drawing target (CANVAS-STAGE-008): the frontmost visible, unlocked, non-standalone frame
 * under the press, else the bare page.
 */
export function drawTarget(session: CanvasSession, p: Point): FrameEntry | undefined {
  return frameAt(session, p, { standalone: false });
}

/** The body element of a frame, for inserting into it. */
export function bodyOf(session: CanvasSession, frame: string): string | undefined {
  try {
    return session.canvas.select(frame, 'body').elements[0];
  } catch {
    return undefined;
  }
}

/** Inserts a drawing into a frame, picks it, and returns its id. */
export function insertInto(
  session: CanvasSession,
  frame: FrameEntry,
  kind: DrawKind,
  pageBox: Box,
  options: DrawOptions = {},
): string | undefined {
  const body = bodyOf(session, frame.id);
  if (!body) return undefined;
  const html = drawingMarkup(kind, intoFrame(pageBox, frame), {
    dark: darkPage(session),
    ...options,
  });
  const applied = session.apply({
    type: 'insertElements',
    frame: frame.id,
    to: { element: body, place: 'last' },
    html,
  });
  const added = applied?.changes.find((c) => c.frame === frame.id && c.elements?.added.length)
    ?.elements?.added[0];
  if (added) session.pick({ frame: frame.id, elements: [added] });
  return added;
}

/** Adds a standalone frame on the bare page holding one drawing, selected. */
export function addStandalone(
  session: CanvasSession,
  kind: DrawKind,
  box: Box,
  options: DrawOptions = {},
): string | undefined {
  const id = newId('f');
  const html = shellHtml(
    drawingMarkup(kind, box, { dark: darkPage(session), inset: true, ...options }),
  );
  const applied = session.apply(
    {
      type: 'addFrame',
      id,
      page: session.view.page,
      name: DRAW_NAMES[kind],
      x: box.x,
      y: box.y,
      width: box.width,
      height: box.height,
      standalone: true,
      html,
    },
    { select: [id] },
  );
  return applied ? id : undefined;
}

/** The body's children of a standalone frame's source. */
function bodyContent(session: CanvasSession, frame: string): string {
  const doc = new DOMParser().parseFromString(session.canvas.frameHtml(frame), 'text/html');
  return doc.body.innerHTML;
}

/**
 * The Frame tool's frame: standalone frames wholly inside, unlocked and unrotated, go into it as
 * groups and are deleted, in the same batch.
 */
export function addDrawnFrame(session: CanvasSession, box: Box): void {
  const id = newId('f');
  const inside = pageFrames(session).filter(
    (f) =>
      f.standalone &&
      !f.locked &&
      !f.rotation &&
      f.x >= box.x &&
      f.y >= box.y &&
      f.x + f.width <= box.x + box.width &&
      f.y + f.height <= box.y + box.height,
  );
  // spec: the groups are written into the new frame's source in the same batch, which is what
  // an `insertElements` of each into its body would make, without naming the new body's id.
  const groups = inside
    .map(
      (f) =>
        `<div data-uo-drawing="group" style="position: absolute; left: ${f.x - box.x}px; top: ${f.y - box.y}px; width: ${f.width}px; height: ${f.height}px; margin: 0;">${bodyContent(session, f.id)}</div>`,
    )
    .join('');
  const html = groups ? FRAME_SOURCE.replace('</body>', `${groups}</body>`) : FRAME_SOURCE;
  session.apply(
    [
      {
        type: 'addFrame',
        id,
        page: session.view.page,
        x: box.x,
        y: box.y,
        width: box.width,
        height: box.height,
        html,
      },
      ...inside.map((f): Op => ({ type: 'deleteFrame', frame: f.id })),
    ],
    { select: [id] },
  );
}

/** A drag (or click) with Frame, Rectangle, Ellipse or Text. */
export function drawBox(stage: StageController, e: PointerEvent, tool: ToolId): void {
  const session = stage.session;
  const from = snapToGuides(stage, designAt(stage, e), e.altKey);
  const start = { x: e.clientX, y: e.clientY };
  const kind = tool === 'frame' ? 'frame' : (tool as 'rectangle' | 'ellipse' | 'text');
  const target = tool === 'frame' ? undefined : drawTarget(session, from);
  let dragging = false;
  let box: Box | undefined;
  follow(e.pointerId, {
    move: (m) => {
      if (!dragging && Math.abs(m.clientX - start.x) + Math.abs(m.clientY - start.y) < 3) return;
      dragging = true;
      const to = snapToGuides(stage, designAt(stage, m), m.altKey);
      box = drawnBox(from, to, m.shiftKey);
      stage.setOverlay({ draw: { box, ellipse: tool === 'ellipse' } });
    },
    up: () => {
      stage.setOverlay({ draw: undefined });
      const size = DEFAULT_SIZE[kind];
      const placed = box ?? {
        x: Math.round(from.x),
        y: Math.round(from.y),
        width: size.width,
        height: size.height,
      };
      session.setTool('select');
      if (kind === 'frame') return addDrawnFrame(session, placed);
      if (kind === 'text') return startText(stage, placed, target, !box);
      if (target) insertInto(session, target, kind, placed);
      else addStandalone(session, kind, placed);
    },
    cancel: () => stage.setOverlay({ draw: undefined }),
  });
}

/**
 * Text (CANVAS-STAGE-008): into a frame, an empty text is inserted and its editing starts in the
 * frame (CANVAS-EDIT-026); on the bare page the stage's own text box takes the typing, and the
 * frame is made when it ends with text.
 */
export function startText(
  stage: StageController,
  box: Box,
  target: FrameEntry | undefined,
  hug = false,
): void {
  const session = stage.session;
  if (target) {
    // A click (no drag) makes a text that hugs its content; a dragged box keeps its size.
    const element = insertInto(session, target, 'text', box, { hug });
    if (!element) return;
    // The runtime starts editing. The iframe takes the keyboard at once, before the runtime
    // handles the request: a frame may move focus inside itself only while it holds it.
    void frameHost(session).bus(target.id).request('uo:edit', { element, selectAll: true });
    focusFrame(stage, target.id);
    return;
  }
  stage.setText({ box });
}

/** Puts the keyboard in a frame's iframe (text editing, CANVAS-EDIT). */
export function focusFrame(stage: StageController, frame: string): void {
  stage.element
    ?.querySelector<HTMLIFrameElement>(`.cv-frame[data-frame="${CSS.escape(frame)}"] iframe`)
    ?.focus({ preventScroll: true });
}

/** Ends the bare page's text box: a standalone "Text" frame when it holds text. */
export function endText(stage: StageController, text: string, height: number): void {
  const draft = stage.text;
  stage.setText(undefined);
  if (!draft || text.trim() === '') return;
  addStandalone(
    stage.session,
    'text',
    { ...draft.box, height: Math.max(1, Math.round(height)) },
    { text },
  );
}
