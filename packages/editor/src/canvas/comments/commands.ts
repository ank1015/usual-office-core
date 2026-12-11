// What the Comment mode's gestures and the threads' buttons apply (CANVAS-COMMENT-008 to -013):
// each is one batch through the session, so one undo step. Ids are the editor's to make (README).

import type { CommentAnchor, ThreadView } from '@usual-office/core/canvas';

import type { CanvasSession } from '../session.ts';
import { frameHost } from '../frames/host.ts';
import { canvasAddress } from '../shell/address.ts';
import { newId, pageFrames } from '../stage/frames.ts';
import {
  type CommentFilter,
  type DeleteScope,
  type Hit,
  type Point,
  anchorAt,
  deleteOps,
  hasPin,
  lastActivity,
  pinPoint,
  postable,
  sameAnchor,
} from './logic.ts';

/** What the frame live on the stage has under a point in its px; null for its background. */
export async function stageHit(session: CanvasSession, frame: string, at: Point): Promise<Hit> {
  const host = frameHost(session);
  if (!host.mounted().includes(frame)) return null;
  const hit = await host
    .bus(frame)
    .request('uo:hit', { x: at.x, y: at.y, mode: 'click', picked: [] });
  return hit ? { element: hit.id, rect: hit.rect } : null;
}

/** The anchor for a page point on the shown page. */
export function anchorOnStage(session: CanvasSession, p: Point): Promise<CommentAnchor> {
  return anchorAt(session.view.page, pageFrames(session), p, (frame, at) =>
    stageHit(session, frame, at),
  );
}

/** Starts a thread; its id, or undefined when refused. */
export function postThread(
  session: CanvasSession,
  anchor: CommentAnchor,
  text: string,
): string | undefined {
  if (!postable(text)) return undefined;
  const id = newId('c');
  return session.apply({ type: 'addComment', id, anchor, text }) ? id : undefined;
}

/** Replies to a thread (reopening it when resolved). False when refused: keep the draft. */
export function reply(session: CanvasSession, thread: string, text: string): boolean {
  if (!postable(text)) return false;
  return !!session.apply({ type: 'replyComment', comment: thread, id: newId('c'), text });
}

export function editMessage(session: CanvasSession, message: string, text: string): boolean {
  if (!postable(text)) return false;
  return !!session.apply({ type: 'editComment', comment: message, text });
}

/** Deletes a message; the first one deletes the thread. */
export function deleteMessage(session: CanvasSession, message: string): boolean {
  return !!session.apply({ type: 'deleteComment', comment: message });
}

export function setResolved(session: CanvasSession, thread: string, resolved: boolean): boolean {
  return !!session.apply({ type: 'resolveThread', comment: thread, resolved });
}

/** Moves a thread to a new anchor; nothing when it is the same place. */
export function moveThread(session: CanvasSession, thread: ThreadView, anchor: CommentAnchor) {
  if (sameAnchor(thread.anchor, anchor)) return false;
  return !!session.apply({ type: 'moveComment', comment: thread.id, anchor });
}

/** Delete in the pane: the thread, all the page's threads, or its resolved ones, in one step. */
export function deleteThreads(session: CanvasSession, scope: DeleteScope, thread?: string) {
  const ops = deleteOps(session.canvas, session.view.page, scope, thread);
  if (ops.length === 0) return false;
  return !!session.apply(ops);
}

/** The pins of the shown page, in page coordinates; `located` the elements' rects by thread. */
export function pagePins(
  session: CanvasSession,
  filter: CommentFilter,
  located: ReadonlyMap<string, Point | null> = new Map(),
): { thread: ThreadView; at: Point }[] {
  const frames = new Map(pageFrames(session).map((f) => [f.id, f]));
  const out: { thread: ThreadView; at: Point }[] = [];
  const ordered = session.mirror
    .pageComments(session.view.page)
    .map((thread, i) => ({ thread, i, at: lastActivity(thread) }))
    .toSorted((a, b) => a.at - b.at || a.i - b.i)
    .map((t) => t.thread);
  for (const thread of ordered) {
    if (!hasPin(thread, filter)) continue;
    const anchor = thread.anchor;
    if (anchor.kind !== 'page' && frames.get(anchor.frame)?.hidden) continue;
    const at = pinPoint(thread, frames, located.get(thread.id));
    if (at) out.push({ thread, at });
  }
  return out;
}

/** The elements' rects for the page's element threads, in their frames' px. */
export async function locatePins(session: CanvasSession): Promise<Map<string, Point | null>> {
  const host = frameHost(session);
  const mounted = new Set(host.mounted());
  const byFrame = new Map<string, ThreadView[]>();
  for (const thread of session.mirror.pageComments(session.view.page)) {
    const { anchor } = thread;
    if (anchor.kind !== 'element' || thread.detached || !mounted.has(anchor.frame)) continue;
    byFrame.set(anchor.frame, [...(byFrame.get(anchor.frame) ?? []), thread]);
  }
  const out = new Map<string, Point | null>();
  await Promise.all(
    [...byFrame].map(async ([frame, threads]) => {
      const elements = threads.map((t) => (t.anchor as { element: string }).element);
      const located = await host.bus(frame).request('uo:locate', { elements });
      const rects = new Map((located ?? []).map((l) => [l.id, l.rect]));
      for (const t of threads) {
        const rect = rects.get((t.anchor as { element: string }).element);
        out.set(t.id, rect ? { x: rect.x, y: rect.y } : null);
      }
    }),
  );
  return out;
}

/** The address of a thread (CANVAS-COMMENT-012): the canvas's with `?comment=<id>`. */
export function commentAddress(session: CanvasSession, thread: string): string {
  const url = new URL(canvasAddress({ page: session.view.page }));
  // The route is in the hash: the thread rides there too, as the frame does.
  const [path, query = ''] = url.hash.split('?');
  const params = new URLSearchParams(query);
  params.set('comment', thread);
  url.hash = `${path}?${params}`;
  return url.href;
}
