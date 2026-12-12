// spec: CANVAS-EDIT-022 (grip edges snap to ruler guides and smart guides; Option frees them),
// CANVAS-EDIT-024 (Ctrl snaps a free move to ruler guides).
// Targets are in page design px: the ruler guides when the rulers show, and for smart guides the
// frame's box and the boxes of the element's parent and siblings.
import type { FrameEntry } from '@usual-office/core/canvas';

import type { Box } from '../stage/camera.ts';
import type { StageController } from '../stage/controller.ts';
import { nearestSnap, type SnapLine, type SnapTargets } from '../stage/geometry.ts';
import { SNAP_PX } from '../stage/gestures.ts';
import type { EditController } from './controller.ts';

/** The ruler guides on the shown page, when the rulers show. */
export function guideTargets(stage: StageController): SnapTargets {
  const session = stage.session;
  if (!stage.rulers) return { boxes: [], vertical: [], horizontal: [] };
  const guides = session.mirror.guidesOnPage(session.view.page);
  return {
    boxes: [],
    vertical: guides.filter((g) => g.axis === 'vertical').map((g) => g.at),
    horizontal: guides.filter((g) => g.axis === 'horizontal').map((g) => g.at),
  };
}

/** Guides plus the frame's box and the parent's and siblings' boxes, measured once. */
export async function smartTargets(
  edit: EditController,
  frame: FrameEntry,
  id: string,
): Promise<SnapTargets> {
  const guides = guideTargets(edit.stage);
  const canvas = edit.session.canvas;
  const parent = edit.ancestors(frame.id, id)[0];
  let near: string[] = [];
  if (parent) {
    try {
      near = [
        parent,
        ...canvas
          .childNodes(frame.id, parent)
          .flatMap((n) => (n.kind === 'element' && n.id !== id ? [n.id] : [])),
      ];
    } catch {
      near = [];
    }
  }
  const located = near.length
    ? ((await edit.bus(frame.id).request('uo:locate', { elements: near })) ?? [])
    : [];
  const boxes: Box[] = [{ x: frame.x, y: frame.y, width: frame.width, height: frame.height }];
  for (const l of located)
    if (l.rect) boxes.push({ ...l.rect, x: frame.x + l.rect.x, y: frame.y + l.rect.y });
  return { ...guides, boxes };
}

/** The snap of moving lines on one axis, within 8 screen px, with the line to draw. */
export function snapAxis(
  moving: readonly number[],
  targets: SnapTargets,
  axis: 'x' | 'y',
  zoom: number,
  span: { from: number; to: number },
): { offset: number; line: SnapLine } | null {
  const best = nearestSnap(moving, targets, axis, SNAP_PX / zoom);
  if (!best) return null;
  const t = best.target;
  const [b0, b1] = !t
    ? [span.from, span.to]
    : axis === 'x'
      ? [t.y, t.y + t.height]
      : [t.x, t.x + t.width];
  return {
    offset: best.offset,
    line: { axis, at: best.at, from: Math.min(span.from, b0), to: Math.max(span.to, b1) },
  };
}
