// spec: CANVAS-EDIT-041 (row drags), CANVAS-EDIT-024 (moving to another frame)
// Rows dropped in the layers panel: within the frame, a move with the placement the runtime works
// out; into another frame, the elements' source form and carried CSS there and their removal
// here, then their placement there, in one undo step; at the root, a standalone frame.
import type { Op } from '@usual-office/core/canvas';

import type { CanvasSession } from '../session.ts';
import type { Box } from '../stage/camera.ts';
import { elementsOntoPage } from '../stage/bare.ts';
import { carriedOps, carriedOf } from './clipboard.ts';
import { editOf, outermostIds, toLocal } from './controller.ts';
import { isLocked, treeOrder } from './model.ts';

/** Containers a drop goes into (CANVAS-EDIT-024). */
export const CONTAINER_TAGS: ReadonlySet<string> = new Set(
  'body div section main article aside header footer nav form fieldset li dt dd td th figure figcaption'.split(
    ' ',
  ),
);

export type RowDrop = { frame: string; element: string; place: 'before' | 'after' | 'last' };

function roots(session: CanvasSession, frame: string, ids: readonly string[]): string[] {
  const edit = editOf(session);
  return treeOrder(
    session.canvas,
    frame,
    outermostIds(ids, (id) => edit.ancestors(frame, id)),
  );
}

function parentOf(session: CanvasSession, frame: string, to: RowDrop): string | undefined {
  if (to.place === 'last') return to.element;
  return editOf(session).ancestors(frame, to.element)[0];
}

// Shared by every editor on the page: it only makes each transfer's key unique.
let transfers = 0;

/**
 * Moves rows within their frame or into another one. Returns whether anything moved. Into
 * another frame, a floating element shows where it was on the page, or at its `placed` box.
 */
export async function dropRows(
  session: CanvasSession,
  from: string,
  ids: readonly string[],
  to: RowDrop,
  placed?: readonly { element: string; box: Box }[],
): Promise<boolean> {
  const canvas = session.canvas;
  const moving = roots(session, from, ids);
  if (moving.length === 0 || moving.some((id) => isLocked(canvas, from, id))) return false;
  const parent = parentOf(session, to.frame, to);
  if (!parent || isLocked(canvas, to.frame, parent)) return false;
  if (to.frame === from) {
    const placements = await editOf(session)
      .bus(from)
      .request('uo:placements', { elements: moving, parent });
    if (!placements) return false;
    const ops: Op[] = [
      {
        type: 'moveElements',
        frame: from,
        elements: moving,
        to: { element: to.element, place: to.place },
      },
    ];
    for (const p of placements) {
      if (Object.keys(p.styles).length === 0) continue;
      ops.push({
        type: 'setStyle',
        frame: from,
        element: p.element,
        styles: p.styles,
        ...(p.important && p.important.length > 0 && { important: p.important }),
      });
    }
    return session.apply(ops) !== undefined;
  }
  const edit = editOf(session);
  // Where each shows on the page now, unless the drag says where it was let go.
  const source = canvas.frame(from);
  const located = placed ? null : await edit.bus(from).request('uo:locate', { elements: moving });
  const pageAt = moving.map((element) => {
    const given = placed?.find((p) => p.element === element)?.box;
    const rect = located?.find((l) => l.id === element)?.rect;
    return given ?? (rect ? { x: source.x + rect.x, y: source.y + rect.y } : null);
  });
  const { parts, css } = carriedOf(session, from, moving);
  const html = parts.join('');
  const ops: Op[] = [
    {
      type: 'insertElements',
      frame: to.frame,
      to: { element: to.element, place: to.place },
      html,
      renameIds: 'clashes',
    },
  ];
  const block = carriedOps(canvas, to.frame, html, css, 'clashes');
  if (block) ops.push(block);
  ops.push({ type: 'removeElements', frame: from, elements: moving });
  // The placement needs the elements laid out in the destination: a second batch, one step.
  const join = `transfer:${++transfers}`;
  const applied = session.apply(ops, { join });
  if (!applied) return false;
  const added = applied.changes.find((c) => c.frame === to.frame)?.elements?.added ?? [];
  const picked = outermostIds(added, (id) => edit.ancestors(to.frame, id));
  const target = canvas.frame(to.frame);
  const at = picked.flatMap((element, i) => {
    const page = pageAt[i];
    return page ? [{ element, ...toLocal(target, page) }] : [];
  });
  const placements = await edit
    .bus(to.frame)
    .request('uo:placements', { elements: picked, parent, at });
  const placing: Op[] = (placements ?? [])
    .filter((p) => Object.keys(p.styles).length > 0)
    .map((p): Op => ({
      type: 'setStyle',
      frame: to.frame,
      element: p.element,
      styles: p.styles,
      ...(p.important && p.important.length > 0 && { important: p.important }),
    }));
  if (placing.length > 0) session.apply(placing, { join });
  if (picked.length > 0) edit.pick(to.frame, picked);
  return true;
}

/**
 * Elements onto the bare page: a standalone frame where they show, or at `placed` (page boxes
 * measured during a drag). Rows dropped at the layers panel's root come here too.
 */
export async function rowsOntoPage(
  session: CanvasSession,
  from: string,
  ids: readonly string[],
  placed?: readonly { element: string; box: Box }[],
): Promise<boolean> {
  const canvas = session.canvas;
  const moving = roots(session, from, ids);
  if (moving.length === 0 || moving.some((id) => isLocked(canvas, from, id))) return false;
  const frame = canvas.frame(from);
  const located = placed
    ? null
    : await editOf(session).bus(from).request('uo:locate', { elements: moving });
  const { scopes, css } = carriedOf(session, from, moving);
  const elements = moving.flatMap((element, i) => {
    const given = placed?.find((p) => p.element === element)?.box;
    const rect = located?.find((l) => l.id === element)?.rect;
    const box =
      given ??
      (rect && {
        x: frame.x + rect.x,
        y: frame.y + rect.y,
        width: rect.width,
        height: rect.height,
      });
    return box ? [{ element, box, scope: scopes[i] }] : [];
  });
  if (elements.length === 0) return false;
  return (
    elementsOntoPage(session, { frame: from, elements, carried: css || undefined }) !== undefined
  );
}
