// Comments in the player (CANVAS-COMMENT-011): with the player's Comment button on, a click on a
// screen is hit-tested by its runtime and opens a composer anchored to that element or frame
// point, exactly as on the stage. The shown screens' pins sit in their frames' design px, the
// same size at every scale, and follow each screen's scroll; threads open in this layer.

import type { CommentAnchor, ThreadView } from '@usual-office/core/canvas';
import { useEffect, useState, useSyncExternalStore } from 'react';

import type { Entry, PlayerController } from '../prototype/controller.ts';
import { useCanvasView } from '../session.ts';
import { postThread } from './commands.ts';
import {
  MAX_TEXT,
  type Point,
  authorColor,
  elementPin,
  initialsOf,
  pinTitle,
  placeholder,
} from './logic.ts';
import { Avatar, ThreadCard, postKey } from './ThreadCard.tsx';
import './comments.css';

const PIN = 28;
const CARD = { width: 300, gap: 8 };

/** A shown screen: where its frame's top-left is in the player's stage, and its scale. */
export type ShownScreen = { entry: Entry; left: number; top: number; scale: number };

type Composer = { key: number; at: Point; anchor: CommentAnchor };

/** The element pins' rects in each screen, by `${key}:${thread}`. */
function useLocated(
  controller: PlayerController,
  screens: readonly ShownScreen[],
  revision: number,
) {
  const [located, setLocated] = useState<Map<string, Point | null>>(new Map());
  const { session } = controller;
  const wanted = screens
    .map((s) => {
      const ids = session.canvas
        .comments({ status: 'active' })
        .flatMap((t) =>
          t.anchor.kind === 'element' && t.anchor.frame === s.entry.frame && !t.detached
            ? [`${t.id}=${t.anchor.element}`]
            : [],
        );
      return `${s.entry.key}:${ids.join(',')}`;
    })
    .join(';');
  useEffect(() => {
    let alive = true;
    // `revision` asks for the places again.
    if (revision < 0) return;
    const asks = wanted
      .split(';')
      .filter(Boolean)
      .map(async (part) => {
        const [key = '', list = ''] = part.split(':');
        const pairs = list
          .split(',')
          .filter(Boolean)
          .map((p) => p.split('=') as [string, string]);
        const rects = await controller.locate(
          Number(key),
          pairs.map(([, element]) => element),
        );
        return pairs.map(([thread, element]) => {
          const rect = rects.get(element);
          return [`${key}:${thread}`, rect ? { x: rect.x, y: rect.y } : null] as const;
        });
      });
    void Promise.all(asks).then(
      (lists) => alive && setLocated(new Map(lists.flat())),
      () => undefined,
    );
    return () => {
      alive = false;
    };
  }, [controller, wanted, revision]);
  return located;
}

export function PlayerComments({
  controller,
  screens,
}: {
  controller: PlayerController;
  screens: readonly ShownScreen[];
}) {
  const { session } = controller;
  const state = useSyncExternalStore(controller.subscribe, controller.getState);
  const revision = useCanvasView(session, (v) => v.generation);
  const [composer, setComposer] = useState<Composer>();
  const [draft, setDraft] = useState('');
  const [open, setOpen] = useState<string>();
  const located = useLocated(controller, screens, revision);
  const on = state.commenting;

  useEffect(
    () =>
      controller.onCommentClick((click) => {
        const point = { x: Math.round(click.x), y: Math.round(click.y) };
        const anchor: CommentAnchor = click.hit
          ? {
              kind: 'element',
              frame: click.entry.frame,
              element: click.hit.element,
              point,
              origin: { x: Math.round(click.hit.rect.x), y: Math.round(click.hit.rect.y) },
            }
          : { kind: 'frame', frame: click.entry.frame, ...point };
        setOpen(undefined);
        setDraft('');
        setComposer({ key: click.entry.key, at: point, anchor });
      }),
    [controller],
  );

  if (!on) return null;

  /** A frame point of a screen in the layer's px, its scroll taken off. */
  const place = (screen: ShownScreen, p: Point): Point => {
    const scroll = state.screenScroll.get(screen.entry.key) ?? { x: 0, y: 0 };
    return {
      x: screen.left + (p.x - scroll.x) * screen.scale,
      y: screen.top + (p.y - scroll.y) * screen.scale,
    };
  };

  const pins: { id: string; at: Point; thread: ThreadView }[] = [];
  for (const screen of screens)
    for (const thread of session.canvas.comments({ status: 'active' })) {
      const { anchor } = thread;
      if (anchor.kind === 'page' || anchor.frame !== screen.entry.frame || thread.detached)
        continue;
      const p =
        anchor.kind === 'frame'
          ? { x: anchor.x, y: anchor.y }
          : elementPin(anchor, located.get(`${screen.entry.key}:${thread.id}`) ?? null);
      if (p) pins.push({ id: `${screen.entry.key}:${thread.id}`, at: place(screen, p), thread });
    }
  const openPin = pins.find((p) => p.thread.id === open);
  const composerScreen = composer && screens.find((s) => s.entry.key === composer.key);
  const composerAt = composer && composerScreen ? place(composerScreen, composer.at) : undefined;

  const post = () => {
    if (!composer) return;
    const id = postThread(session, composer.anchor, draft);
    if (!id) return;
    setComposer(undefined);
    setDraft('');
    setOpen(id);
  };

  return (
    <div
      className="cm-player"
      onKeyDown={(e) => {
        if (e.key !== 'Escape') return;
        e.stopPropagation();
        if (composer) setComposer(undefined);
        else setOpen(undefined);
      }}
    >
      {pins.map(({ id, at, thread }) => {
        const first = thread.messages[0]?.author;
        return (
          <button
            key={id}
            type="button"
            className="cm-pin"
            title={pinTitle(thread)}
            aria-label={`Thread: ${pinTitle(thread)}`}
            aria-expanded={open === thread.id}
            style={{
              left: at.x,
              top: at.y - PIN,
              background: first ? authorColor(first.id) : undefined,
            }}
            onClick={() => {
              setComposer(undefined);
              setOpen(open === thread.id ? undefined : thread.id);
            }}
          >
            {first ? initialsOf(first.name) : ''}
          </button>
        );
      })}
      {openPin ? (
        <div
          className="cm-popover"
          style={{
            left: openPin.at.x + PIN + CARD.gap,
            top: Math.max(CARD.gap, openPin.at.y - PIN),
          }}
        >
          <ThreadCard
            session={session}
            thread={openPin.thread}
            onClose={() => setOpen(undefined)}
          />
        </div>
      ) : null}
      {composer && composerAt ? (
        <div className="cm-composer" style={{ left: composerAt.x, top: composerAt.y - PIN }}>
          <span
            className="cm-pin cm-pin-new"
            style={{ background: authorColor(session.author.id) }}
          >
            {initialsOf(session.author.name)}
          </span>
          <div className="cm-composer-box">
            <Avatar author={session.author} />
            <textarea
              aria-label="Comment"
              placeholder={placeholder(composer.anchor.kind)}
              rows={1}
              value={draft}
              maxLength={MAX_TEXT}
              autoFocus
              onChange={(e) => setDraft(e.currentTarget.value)}
              onBlur={() => draft.trim() === '' && setComposer(undefined)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') return;
                e.stopPropagation();
                postKey(e, post);
              }}
            />
          </div>
        </div>
      ) : null}
    </div>
  );
}
