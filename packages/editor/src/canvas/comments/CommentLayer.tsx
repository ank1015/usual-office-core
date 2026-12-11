// Comments over the stage (CANVAS-COMMENT-008, -009): in Comment mode a click opens a composer
// anchored to what is under it; the page's pins, each in its first author's colour and the same
// size at every zoom; a pin's thread open beside it; dragging a pin moves its thread. Escape
// closes the composer or the thread, then leaves Comment mode for the mode before it.

import type { CommentAnchor, ThreadView } from '@usual-office/core/canvas';
import {
  memo,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
  useEffect,
  useRef,
  useState,
} from 'react';

import { frameHost } from '../frames/host.ts';
import { useCanvasCommentsVersion, usePageComments, usePageFrames } from '../mirror.ts';
import { type CanvasMode, type CanvasSession, useCanvasCamera, useCanvasView } from '../session.ts';
import type { SlotProps } from '../slots.tsx';
import { toScreen } from '../stage/camera.ts';
import { stageOf } from '../stage/controller.ts';
import { designAt } from '../stage/gestures.ts';
import { held } from '../stage/held.ts';
import { anchorOnStage, locatePins, moveThread, pagePins, postThread } from './commands.ts';
import {
  DRAG_THRESHOLD,
  MAX_TEXT,
  hasPin,
  type Point,
  authorColor,
  initialsOf,
  pinTitle,
  placeholder,
} from './logic.ts';
import { showThread } from './CommentsPane.tsx';
import { commentState, setCommentState, useCommentState } from './store.ts';
import { Avatar, ThreadCard, postKey } from './ThreadCard.tsx';
import './comments.css';
import { isEventFor } from '../../host.tsx';

/** The pin's size in screen px, at every zoom. */
const PIN = 28;
const CARD = { width: 300, gap: 8 };

type Composer = { at: Point; anchor: CommentAnchor };
type Drag = { thread: string; x0: number; y0: number; x: number; y: number; moved: boolean };

/** The cursor in Comment mode: a small pin in the author's colour, its tip at the hot spot. */
function pinCursor(color: string): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24"><path d="M2 22V11a9 9 0 1 1 9 9H2z" fill="${color}" stroke="white" stroke-width="1.5"/></svg>`;
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}") 2 22, crosshair`;
}

const EMPTY_LOCATED = new Map<string, Point | null>();

/** The element pins' places, found again when the page changes or a frame (re)loads. */
function useLocated(
  session: CanvasSession,
  page: string,
  comments: readonly ThreadView[],
  revision: string,
  on: boolean,
) {
  const [located, setLocated] = useState<Map<string, Point | null>>(EMPTY_LOCATED);
  const [loads, setLoads] = useState(0);
  const hasElementAnchor = comments.some((t) => t.anchor.kind === 'element');
  useEffect(() => {
    if (!on || !hasElementAnchor) return;
    const host = frameHost(session);
    const frames = new Set(
      comments.flatMap((t) => (t.anchor.kind === 'element' ? [t.anchor.frame] : [])),
    );
    const stops = [...frames].map((f) => host.bus(f).onReady(() => setLoads((n) => n + 1)));
    return () => {
      for (const stop of stops) stop();
    };
  }, [session, comments, hasElementAnchor, on]);
  useEffect(() => {
    if (!on || !hasElementAnchor) return;
    let alive = true;
    // `loads`, `revision` and `page` ask for the places again.
    if (loads < 0 || revision === '' || page === '\0') return;
    void locatePins(session).then(
      (m) => alive && setLocated(m),
      () => undefined,
    );
    return () => {
      alive = false;
    };
  }, [session, page, hasElementAnchor, revision, loads, on]);
  return hasElementAnchor ? located : EMPTY_LOCATED;
}

export const CommentLayer = memo(function CommentLayer({ session }: SlotProps) {
  const mode = useCanvasView(session, (v) => v.mode);
  const page = useCanvasView(session, (v) => v.page);
  const commentsVersion = useCanvasCommentsVersion(session);
  const pageFrames = usePageFrames(session, page);
  const revision = `${commentsVersion}:${pageFrames.map((f) => f.revision).join(',')}`;
  const pageComments = usePageComments(session, page);
  const { open, hidden, filter } = useCommentState(session);
  const [placed, setComposer] = useState<Composer & { page: string }>();
  const [draft, setDraft] = useState('');
  const [drag, setDrag] = useState<Drag>();
  const beforeRef = useRef<CanvasMode>('editing');
  const card = useRef<HTMLDivElement>(null);
  const composerRef = useRef<HTMLDivElement>(null);
  const commenting = mode === 'comment';
  useEffect(() => {
    if (!commenting) beforeRef.current = mode;
  }, [commenting, mode]);
  // Pins show while editing or commenting; Prototype mode draws its own layer.
  const showing = mode === 'editing' || mode === 'viewing' || commenting;
  const located = useLocated(session, page, pageComments, revision, showing);

  // A composer belongs to its page, and goes with the modes without pins.
  const composer = placed && placed.page === page && showing ? placed : undefined;
  const stage = stageOf(session);
  const pins = showing && pageComments.length > 0 ? pagePins(session, filter, located) : [];
  const openPin = open === undefined ? undefined : pins.find((p) => p.thread.id === open);
  const author = session.author;

  // A link to a thread (CANVAS-COMMENT-012), used once: its page, the stage on its pin (or its
  // frame, when detached), the thread open. A thread that is gone opens the tab only.
  useEffect(() => {
    const route = session.host?.route;
    if (!route?.comment) return;
    const thread = session.mirror.allComments().find((t) => t.id === route.comment);
    if (!thread) return;
    const { comment: _comment, ...rest } = route;
    session.navigate(rest, { replace: true });
    stageOf(session).fittedOnce = true;
    if (thread.page) session.showPage(thread.page);
    requestAnimationFrame(() => showThread(session, thread));
  }, [session]);

  // Leaving the modes with pins closes the open thread.
  useEffect(() => {
    if (!showing && commentState(session).open !== undefined)
      setCommentState(session, { open: undefined });
  }, [session, showing]);
  // A thread that is gone, not on this page, or without a pin closes.
  const openThread =
    open === undefined ? undefined : session.mirror.pageComments(page).find((t) => t.id === open);
  const gone = open !== undefined && (!openThread || !hasPin(openThread, filter));
  useEffect(() => {
    if (gone) setCommentState(session, { open: undefined });
  }, [session, gone]);

  // Escape: the drag, then the composer, then the thread, then Comment mode.
  const composing = composer !== undefined;
  const empty = draft.trim() === '';
  useEffect(() => {
    if (!commenting && !composing && open === undefined) return;
    const onKey = (e: KeyboardEvent) => {
      // Another editor's Escape is its own.
      if (e.key !== 'Escape' || e.isComposing || !isEventFor(session.editor, e)) return;
      const target = e.target instanceof Element ? e.target : null;
      const ours =
        !!target && (!!card.current?.contains(target) || !!composerRef.current?.contains(target));
      if (
        !ours &&
        target?.closest(
          'input, textarea, select, [contenteditable], [role="menu"], [role="dialog"]',
        )
      )
        return;
      if (composing) {
        if (empty) setComposer(undefined);
      } else if (open !== undefined) setCommentState(session, { open: undefined });
      else if (commenting) session.setMode(beforeRef.current);
      else return;
      e.preventDefault();
      e.stopImmediatePropagation();
    };
    addEventListener('keydown', onKey, true);
    return () => removeEventListener('keydown', onKey, true);
  }, [session, commenting, composing, empty, open]);

  // A click outside closes the thread, and an empty composer.
  useEffect(() => {
    if (!composing && open === undefined) return;
    const onDown = (e: PointerEvent) => {
      const target = e.target instanceof Element ? e.target : null;
      if (!target || target.closest('[role="menu"], .cm-pin')) return;
      if (composing && !composerRef.current?.contains(target) && empty) setComposer(undefined);
      if (open !== undefined && !card.current?.contains(target))
        setCommentState(session, { open: undefined });
    };
    addEventListener('pointerdown', onDown, true);
    return () => removeEventListener('pointerdown', onDown, true);
  }, [session, composing, empty, open]);

  if (!showing || (!commenting && pins.length === 0 && !composer)) return null;

  const press = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || held.space || held.z) return;
    e.stopPropagation();
    e.preventDefault();
    if (session.viewing) return;
    if (composer && !empty) return;
    if (open !== undefined) return;
    const at = designAt(stage, e.nativeEvent);
    void anchorOnStage(session, at).then((anchor) => {
      setDraft('');
      setComposer({ at, anchor, page });
    });
  };

  const post = () => {
    if (!composer) return;
    const id = postThread(session, composer.anchor, draft);
    if (!id) return;
    setComposer(undefined);
    setDraft('');
    setCommentState(session, { open: id });
  };

  return (
    <div className="cm-layer">
      {commenting ? (
        <div
          className="cm-capture"
          style={{ cursor: pinCursor(authorColor(author.id)) }}
          onPointerDown={press}
        />
      ) : null}
      {pins.length > 0 || composer ? (
        <CommentPins
          session={session}
          pins={pins}
          open={open}
          openPin={openPin}
          hidden={hidden}
          drag={drag}
          setDrag={setDrag}
          composer={composer}
          setComposer={setComposer}
          draft={draft}
          setDraft={setDraft}
          post={post}
          card={card}
          composerRef={composerRef}
        />
      ) : null}
    </div>
  );
});

/** Camera-dependent pins, open thread popover, and composer: mounted only when non-empty. */
function CommentPins({
  session,
  pins,
  open,
  openPin,
  hidden,
  drag,
  setDrag,
  composer,
  setComposer,
  draft,
  setDraft,
  post,
  card,
  composerRef,
}: {
  session: CanvasSession;
  pins: ReturnType<typeof pagePins>;
  open: string | undefined;
  openPin: ReturnType<typeof pagePins>[number] | undefined;
  hidden: boolean;
  drag: Drag | undefined;
  setDrag: (next: Drag | undefined) => void;
  composer: (Composer & { page: string }) | undefined;
  setComposer: (next: (Composer & { page: string }) | undefined) => void;
  draft: string;
  setDraft: (next: string) => void;
  post: () => void;
  card: RefObject<HTMLDivElement | null>;
  composerRef: RefObject<HTMLDivElement | null>;
}) {
  const camera = useCanvasCamera(session);
  const stage = stageOf(session);
  const author = session.author;

  const pinDown = (thread: ThreadView) => (e: ReactPointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    setDrag({
      thread: thread.id,
      x0: e.clientX,
      y0: e.clientY,
      x: e.clientX,
      y: e.clientY,
      moved: false,
    });
  };
  const pinMove = (e: ReactPointerEvent<HTMLButtonElement>) => {
    if (!drag) return;
    const moved =
      drag.moved || Math.hypot(e.clientX - drag.x0, e.clientY - drag.y0) > DRAG_THRESHOLD;
    if (moved && session.viewing) return;
    setDrag({ ...drag, x: e.clientX, y: e.clientY, moved });
  };
  const pinUp = (thread: ThreadView) => (e: ReactPointerEvent<HTMLButtonElement>) => {
    if (!drag) return;
    setDrag(undefined);
    if (!drag.moved) {
      setComposer(undefined);
      setCommentState(session, { open: open === thread.id ? undefined : thread.id });
      return;
    }
    const at = designAt(stage, e.nativeEvent);
    void anchorOnStage(session, at).then((anchor) => moveThread(session, thread, anchor));
  };
  // Escape cancels a drag.
  const cancelDrag = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape' && drag) {
      e.stopPropagation();
      setDrag(undefined);
    }
  };

  const area = stage.area();
  const stageRect = drag?.moved ? stage.rect() : undefined;
  const cardAt = (pin: Point) => {
    const left = pin.x + PIN + CARD.gap;
    const flip = left + CARD.width > area.x + area.width;
    return {
      left: flip ? Math.max(area.x, pin.x - CARD.gap - CARD.width) : left,
      top: Math.max(area.y + CARD.gap, pin.y - PIN),
    };
  };

  return (
    <>
      {pins.map(({ thread, at }) => {
        const shown = hidden && thread.id !== open;
        if (shown) return null;
        const dragged = drag?.thread === thread.id && drag.moved;
        const s = toScreen(camera, at);
        const x = dragged && stageRect ? drag.x - stageRect.left : s.x;
        const y = dragged && stageRect ? drag.y - stageRect.top : s.y;
        const first = thread.messages[0]?.author;
        return (
          <button
            key={thread.id}
            type="button"
            className="cm-pin"
            title={pinTitle(thread)}
            aria-label={`Thread: ${pinTitle(thread)}`}
            aria-expanded={open === thread.id}
            data-resolved={thread.resolved || undefined}
            data-dragging={dragged || undefined}
            style={{
              left: x,
              top: y - PIN,
              background: first ? authorColor(first.id) : undefined,
            }}
            onPointerDown={pinDown(thread)}
            onPointerMove={pinMove}
            onPointerUp={pinUp(thread)}
            onPointerCancel={() => setDrag(undefined)}
            onKeyDown={cancelDrag}
            onClick={(e) => {
              // A keyboard press opens it; pointer presses are handled on pointer up.
              if (e.detail !== 0) return;
              setCommentState(session, { open: open === thread.id ? undefined : thread.id });
            }}
          >
            {first ? initialsOf(first.name) : ''}
          </button>
        );
      })}
      {openPin ? (
        <div
          ref={card}
          className="cm-popover"
          style={cardAt(toScreen(camera, openPin.at))}
          onPointerDown={(e) => e.stopPropagation()}
          onWheel={(e) => e.stopPropagation()}
        >
          <ThreadCard
            session={session}
            thread={openPin.thread}
            onClose={() => setCommentState(session, { open: undefined })}
          />
        </div>
      ) : null}
      {composer ? (
        <div
          ref={composerRef}
          className="cm-composer"
          style={(() => {
            const s = toScreen(camera, composer.at);
            return { left: s.x, top: s.y - PIN };
          })()}
          onPointerDown={(e) => e.stopPropagation()}
        >
          <span className="cm-pin cm-pin-new" style={{ background: authorColor(author.id) }}>
            {initialsOf(author.name)}
          </span>
          <div className="cm-composer-box">
            <Avatar author={author} />
            <textarea
              aria-label="Comment"
              placeholder={placeholder(composer.anchor.kind)}
              rows={1}
              value={draft}
              maxLength={MAX_TEXT}
              autoFocus
              onChange={(e) => setDraft(e.currentTarget.value)}
              onKeyDown={(e) => {
                e.stopPropagation();
                postKey(e, post);
              }}
            />
          </div>
        </div>
      ) : null}
    </>
  );
}
