// Comments in the editor (CANVAS-COMMENT-008 to -013), without the drawing: where a thread's pin
// sits, which threads the pane lists and which have pins, what a click or a dropped pin anchors
// to, and the operations each command applies. (doop: src/lib/comments.ts, commentMove.ts,
// shared/comments.ts `elementCommentPosition`.)

import type {
  Canvas,
  CommentAnchor,
  FrameEntry,
  LayerEntry,
  ThreadView,
} from '@usual-office/core/canvas';

export type Point = { x: number; y: number };
export type Rect = Point & { width: number; height: number };
type Placed = Pick<FrameEntry, 'x' | 'y' | 'width' | 'height' | 'rotation'>;

/** The pane's filter (DOCS-COMMENT-003). */
export type CommentFilter = 'all' | 'active' | 'resolved';
export const FILTERS: readonly CommentFilter[] = ['all', 'active', 'resolved'];
export const FILTER_LABELS: Record<CommentFilter, string> = {
  all: 'All',
  active: 'Active',
  resolved: 'Resolved',
};

/** The longest message (CANVAS-COMMENT-001). */
export const MAX_TEXT = 4000;

/** Past this many screen px a press on a pin is a drag (doop `DRAG_THRESHOLD_PX`). */
export const DRAG_THRESHOLD = 3;

/** Whether text can be posted: not empty, not only whitespace, at most 4000 characters. */
export const postable = (text: string) => text.trim() !== '' && text.length <= MAX_TEXT;

/** The composer's placeholder for what a click landed on (CANVAS-COMMENT-008). */
export function placeholder(kind: CommentAnchor['kind']): string {
  if (kind === 'element') return 'Comment on this element…';
  if (kind === 'frame') return 'Comment on this frame…';
  return 'Comment here…';
}

/** The latest time anything happened in a thread: a message, an edit or its resolving. */
export function lastActivity(thread: ThreadView): number {
  let at = thread.resolvedAt ?? 0;
  for (const m of thread.messages) at = Math.max(at, m.at, m.editedAt ?? 0);
  return at;
}

/** The pane's threads of a page: newest activity first (CANVAS-COMMENT-010). */
export function paneThreads(canvas: Canvas, page: string, filter: CommentFilter): ThreadView[] {
  return canvas
    .comments({ page, status: filter })
    .map((thread, i) => ({ thread, i, at: lastActivity(thread) }))
    .toSorted((a, b) => b.at - a.at || b.i - a.i)
    .map((t) => t.thread);
}

/** The page's count of active threads: the Comment tool's badge. */
export function activeCount(canvas: Canvas, page: string): number {
  return canvas.commentCounts()[page]?.active ?? 0;
}

/**
 * Whether a thread has a pin: attached, and unresolved unless the pane is filtered to resolved
 * threads (CANVAS-COMMENT-009).
 */
// spec: "Resolved threads have no pin unless the pane's filter shows them" read as the Resolved
// filter only, so that resolving under All removes the pin and Reopen brings it back.
export function hasPin(thread: ThreadView, filter: CommentFilter): boolean {
  if (thread.detached) return false;
  return !thread.resolved || filter === 'resolved';
}

/** A page point in a frame's own design px: unturned about its centre, from its top-left. */
export function intoFrame(frame: Placed, p: Point): Point {
  const cx = frame.x + frame.width / 2;
  const cy = frame.y + frame.height / 2;
  const r = (-(frame.rotation || 0) * Math.PI) / 180;
  const dx = p.x - cx;
  const dy = p.y - cy;
  return {
    x: dx * Math.cos(r) - dy * Math.sin(r) + frame.width / 2,
    y: dx * Math.sin(r) + dy * Math.cos(r) + frame.height / 2,
  };
}

/** A point in a frame's design px on the page, turned with the frame. */
export function outOfFrame(frame: Placed, p: Point): Point {
  const r = ((frame.rotation || 0) * Math.PI) / 180;
  const dx = p.x - frame.width / 2;
  const dy = p.y - frame.height / 2;
  return {
    x: frame.x + frame.width / 2 + dx * Math.cos(r) - dy * Math.sin(r),
    y: frame.y + frame.height / 2 + dx * Math.sin(r) + dy * Math.cos(r),
  };
}

/** Whether a frame-px point is on the frame. */
export const insideFrame = (frame: Placed, p: Point) =>
  p.x >= 0 && p.y >= 0 && p.x <= frame.width && p.y <= frame.height;

/**
 * Where an element thread's pin sits in its frame's px (doop `elementCommentPosition`): at its
 * point while the element's top-left is within 0.5 px of where it was, else at the element's
 * top-left. `rect` is where the element is now, `null` when it is not drawn.
 */
export function elementPin(
  anchor: Extract<CommentAnchor, { kind: 'element' }>,
  rect: Point | null,
): Point | undefined {
  if (!rect) return anchor.point;
  const { point, origin } = anchor;
  if (!point) return { x: rect.x, y: rect.y };
  if (!origin) return point;
  const still = Math.abs(rect.x - origin.x) <= 0.5 && Math.abs(rect.y - origin.y) <= 0.5;
  return still ? point : { x: rect.x, y: rect.y };
}

/**
 * Where a thread's pin sits on the page: `frames` the page's frames by id, `located` the
 * element's rect in its frame's px (from the frame's runtime). Undefined when it has none here.
 */
export function pinPoint(
  thread: ThreadView,
  frames: ReadonlyMap<string, Placed>,
  located?: Point | null,
): Point | undefined {
  const { anchor } = thread;
  if (thread.detached) return undefined;
  if (anchor.kind === 'page') return { x: anchor.x, y: anchor.y };
  const frame = frames.get(anchor.frame);
  if (!frame) return undefined;
  if (anchor.kind === 'frame') return outOfFrame(frame, anchor);
  const at = elementPin(anchor, located ?? null);
  return at ? outOfFrame(frame, at) : undefined;
}

/** What a frame's runtime answers for an element under a point, in frame px. */
export type Hit = { element: string; rect: Point } | null;

type HitFrame = Placed & { id: string; hidden: boolean };

/**
 * The anchor for a click or a dropped pin at a page point: the element under it in the frontmost
 * frame there (a turned frame is hit in its own axes; locked ones count), the frame's background,
 * or the bare page. `frames` are the page's, back first; `probe` asks a frame what is at a point.
 */
export async function anchorAt(
  page: string,
  frames: readonly HitFrame[],
  p: Point,
  probe: (frame: string, at: Point) => Promise<Hit>,
): Promise<CommentAnchor> {
  const frame = frames.findLast((f) => !f.hidden && insideFrame(f, intoFrame(f, p)));
  if (!frame) return { kind: 'page', page, x: round(p.x), y: round(p.y) };
  const at = intoFrame(frame, p);
  const point = { x: round(at.x), y: round(at.y) };
  const hit = await probe(frame.id, at).catch(() => null);
  if (hit)
    return {
      kind: 'element',
      frame: frame.id,
      element: hit.element,
      point,
      origin: { x: round(hit.rect.x), y: round(hit.rect.y) },
    };
  return { kind: 'frame', frame: frame.id, ...point };
}

const round = (n: number) => Math.round(n * 100) / 100;

/** Whether two anchors pin to the same place (a move to it changes nothing). */
export function sameAnchor(a: CommentAnchor, b: CommentAnchor): boolean {
  if (a.kind === 'element' && b.kind === 'element')
    return (
      a.frame === b.frame &&
      a.element === b.element &&
      a.point?.x === b.point?.x &&
      a.point?.y === b.point?.y
    );
  if (a.kind === 'frame' && b.kind === 'frame')
    return a.frame === b.frame && a.x === b.x && a.y === b.y;
  if (a.kind === 'page' && b.kind === 'page')
    return a.page === b.page && a.x === b.x && a.y === b.y;
  return false;
}

/** What Delete offers (CANVAS-COMMENT-010). */
export type DeleteScope = 'thread' | 'all' | 'resolved';
export const DELETE_LABELS: Record<DeleteScope, string> = {
  thread: 'Delete thread',
  all: 'Delete all threads',
  resolved: 'Delete all resolved threads',
};

/** The operations of a Delete: one `deleteComment` per thread, applied as one step. */
export function deleteOps(
  canvas: Canvas,
  page: string,
  scope: DeleteScope,
  thread?: string,
): { type: 'deleteComment'; comment: string }[] {
  const ids =
    scope === 'thread'
      ? thread === undefined
        ? []
        : [thread]
      : canvas.comments({ page, status: scope === 'all' ? 'all' : 'resolved' }).map((t) => t.id);
  return ids.map((comment) => ({ type: 'deleteComment', comment }));
}

/** Each frame's layer names by element id, read once per revision of the canvas. */
const layerNames = new WeakMap<
  Canvas,
  { revision: number; frames: Map<string, Map<string, string>> }
>();

/** An element's layer name, as the layers list shows it (CANVAS-EDIT-041), or undefined. */
export function layerName(canvas: Canvas, frame: string, element: string): string | undefined {
  const revision = canvas.revision();
  let known = layerNames.get(canvas);
  if (known?.revision !== revision) {
    known = { revision, frames: new Map() };
    layerNames.set(canvas, known);
  }
  let names = known.frames.get(frame);
  if (!names) {
    const found = new Map<string, string>();
    const walk = (list: readonly LayerEntry[]) => {
      for (const layer of list) {
        found.set(layer.id, layer.label);
        walk(layer.children);
      }
    };
    try {
      walk(canvas.layers(frame));
    } catch {
      /* A frame that is gone has no layers. */
    }
    names = found;
    known.frames.set(frame, names);
  }
  return names.get(element);
}

/**
 * Where a thread is, for its row: the element's layer name in its frame ("Button in Frame 1"),
 * the frame's name, "Page", or "Element removed".
 */
export function whereLabel(canvas: Canvas, thread: ThreadView): string {
  if (thread.detached) return 'Element removed';
  const { anchor } = thread;
  if (anchor.kind === 'page') return 'Page';
  let frame: string;
  try {
    frame = canvas.frame(anchor.frame).name;
  } catch {
    return 'Page';
  }
  if (anchor.kind !== 'element') return frame;
  const element = layerName(canvas, anchor.frame, anchor.element);
  return element ? `${element} in ${frame}` : frame;
}

/** A message's full time, for its tooltip: the local date and time. */
export function messageTime(at: number): string {
  return new Date(at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}

const yearOf = (t: number) => new Date(t).getFullYear();
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/**
 * A message's time as a design tool shows it: "just now", "5 min ago", "3 hr ago", "2 days ago",
 * then the date ("Mar 4", with the year when it is not this one's).
 */
export function relativeTime(at: number, now = Date.now()): string {
  const ago = Math.max(0, now - at);
  if (ago < MINUTE) return 'just now';
  if (ago < HOUR) return `${Math.floor(ago / MINUTE)} min ago`;
  if (ago < DAY) return `${Math.floor(ago / HOUR)} hr ago`;
  const days = Math.floor(ago / DAY);
  if (days < 7) return days === 1 ? '1 day ago' : `${days} days ago`;
  return new Date(at).toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    ...(yearOf(at) === yearOf(now) ? {} : { year: 'numeric' }),
  });
}

/** The pin's tooltip: the author, the first text and the reply count. */
export function pinTitle(thread: ThreadView): string {
  const [first] = thread.messages;
  const replies = thread.messages.length - 1;
  const count = replies === 1 ? '1 reply' : `${replies} replies`;
  return `${first?.author.name ?? ''}: ${first?.text ?? ''}${replies ? ` (${count})` : ''}`;
}

/** The colours of people's pins and initials (CANVAS-COMMENT-007), one picked by the author's id. */
const AUTHOR_COLORS = ['#7719aa', '#0f6cbd', '#0f7c41', '#c239b3', '#ca5010', '#038387', '#4f6bed'];

export function authorColor(id: string): string {
  let hash = 0;
  for (const c of id) hash = (hash * 31 + (c.codePointAt(0) ?? 0)) >>> 0;
  return AUTHOR_COLORS[hash % AUTHOR_COLORS.length] ?? '#7719aa';
}

/** A name's initials: its first and last words' first letters. */
export function initialsOf(name: string | undefined): string {
  const words = (name ?? '').trim().split(/\s+/).filter(Boolean);
  const letters = words.length > 1 ? [words[0], words.at(-1)] : [words[0]];
  return letters.map((w) => w?.charAt(0).toLocaleUpperCase() ?? '').join('') || '?';
}

/** The reply count's words: "1 reply", "3 replies". */
export function repliesLabel(thread: ThreadView): string {
  const n = thread.messages.length - 1;
  return n === 1 ? '1 reply' : `${n} replies`;
}
