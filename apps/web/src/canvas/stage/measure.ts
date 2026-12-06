// Measuring (CANVAS-STAGE-021): with ⌥ held, lines from the selection's box to the frame under
// the pointer, each with its length. (doop: src/lib/measure.ts.)
import type { CanvasSession } from '../session.ts';
import { unionBox, type Box, type Point } from './camera.ts';
import type { MeasureLine } from './controller.ts';
import { frameAt, selectedFrames } from './frames.ts';
import { shownBox } from './geometry.ts';

const TINY = 0.005;

/** The lines between two boxes. */
export function measureBoxes(a: Box, b: Box): MeasureLine[] {
  const lines: MeasureLine[] = [];
  const ar = a.x + a.width,
    ab = a.y + a.height,
    br = b.x + b.width,
    bb = b.y + b.height;
  const apartX = b.x >= ar || a.x >= br;
  const apartY = b.y >= ab || a.y >= bb;
  if (!apartX && !apartY) {
    // Overlapping, or one inside the other: edge to matching edge through the overlap's middle.
    const my = (Math.max(a.y, b.y) + Math.min(ab, bb)) / 2;
    const mx = (Math.max(a.x, b.x) + Math.min(ar, br)) / 2;
    const push = (l: MeasureLine) => {
      const length = Math.hypot(l.x2 - l.x1, l.y2 - l.y1);
      if (length >= TINY) lines.push({ ...l, length });
    };
    push({ x1: a.x, y1: my, x2: b.x, y2: my });
    push({ x1: ar, y1: my, x2: br, y2: my });
    push({ x1: mx, y1: a.y, x2: mx, y2: b.y });
    push({ x1: mx, y1: ab, x2: mx, y2: bb });
    return lines;
  }
  if (apartX) {
    // Across the horizontal gap, at the middle of the rows they share, else at the box's middle.
    const shared = Math.min(ab, bb) - Math.max(a.y, b.y);
    const y = shared >= 0 ? Math.max(a.y, b.y) + shared / 2 : a.y + a.height / 2;
    const [x1, x2] = b.x >= ar ? [ar, b.x] : [a.x, br];
    if (x2 - x1 >= TINY) lines.push({ x1, y1: y, x2, y2: y, length: x2 - x1 });
    if (shared < 0) {
      const edge = b.x >= ar ? b.x : br;
      lines.push({ x1: edge, y1: y < b.y ? b.y : bb, x2: edge, y2: y, dashed: true });
    }
  }
  if (apartY) {
    const shared = Math.min(ar, br) - Math.max(a.x, b.x);
    const x = shared >= 0 ? Math.max(a.x, b.x) + shared / 2 : a.x + a.width / 2;
    const [y1, y2] = b.y >= ab ? [ab, b.y] : [a.y, bb];
    if (y2 - y1 >= TINY) lines.push({ x1: x, y1, x2: x, y2, length: y2 - y1 });
    if (shared < 0) {
      const edge = b.y >= ab ? b.y : bb;
      lines.push({ x1: x < b.x ? b.x : br, y1: edge, x2: x, y2: edge, dashed: true });
    }
  }
  return lines;
}

/** The lines from the selection to the frame under a design point. */
export function measure(session: CanvasSession, p: Point): MeasureLine[] | undefined {
  const selection = unionBox(selectedFrames(session).map((f) => shownBox(f)));
  const target = frameAt(session, p, { locked: true });
  if (!selection || !target || session.view.selection.includes(target.id)) return undefined;
  return measureBoxes(selection, shownBox(target));
}
