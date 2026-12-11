// The Comments pane (CANVAS-COMMENT-010), the right sidebar in Comment mode: the page's threads,
// newest activity first, filtered All, Active or Resolved. A row gives the author, time, text,
// where it is, the reply count and Resolve or Reopen; clicking it flies the stage to the pin and
// opens the thread there, with the row's reply box. Delete offers the thread, all threads or
// all resolved threads, each one step.

import type { ThreadView } from '@usual-office/core/canvas';
import { useMemo, useRef } from 'react';

import type { MenuEntry } from '../../editor/ribbon/menu.tsx';
import { usePageComments } from '../mirror.ts';
import { type CanvasSession, type CanvasView, useCanvasView } from '../session.ts';
import { useContextMenu } from '../shell/ContextMenu.tsx';
import type { SlotProps } from '../slots.tsx';
import { stageOf } from '../stage/controller.ts';
import { pageFrames } from '../stage/frames.ts';
import { IconButton, Select } from '../ui/index.ts';
import { deleteThreads, setResolved } from './commands.ts';
import { CommentGlyph } from './glyphs.tsx';
import {
  type CommentFilter,
  DELETE_LABELS,
  FILTERS,
  FILTER_LABELS,
  lastActivity,
  pinPoint,
  repliesLabel,
} from './logic.ts';
import { setCommentState, useCommentState } from './store.ts';
import { Avatar, Byline, ReplyBox, copyLink } from './ThreadCard.tsx';
import './comments.css';

/** Flies the stage to a thread's pin (its frame for an element not drawn yet) and opens it. */
export function showThread(session: CanvasSession, thread: ThreadView) {
  const frames = new Map(pageFrames(session).map((f) => [f.id, f]));
  const { anchor } = thread;
  const frame = anchor.kind === 'page' ? undefined : frames.get(anchor.frame);
  const at = pinPoint(thread, frames);
  const stage = stageOf(session);
  if (at) stage.centreOn({ x: at.x, y: at.y, width: 0, height: 0 });
  else if (frame) stage.centreOn(frame);
  setCommentState(session, { open: thread.detached ? undefined : thread.id });
}

function whereFromMirror(session: CanvasSession, thread: ThreadView): string {
  if (thread.detached) return 'Element removed';
  const { anchor } = thread;
  if (anchor.kind === 'page') return 'Page';
  const frame = session.mirror.frame(anchor.frame)?.name;
  if (!frame) return 'Page';
  if (anchor.kind !== 'element') return frame;
  const layer = session.mirror.frameLayerMap(anchor.frame).get(anchor.element)?.layer;
  return layer?.label ? `${layer.label} in ${frame}` : frame;
}

const selectPage = (v: CanvasView) => v.page;

function Row({
  session,
  thread,
  open,
  openMenu,
}: {
  session: CanvasSession;
  thread: ThreadView;
  open: boolean;
  openMenu: (at: { clientX: number; clientY: number }) => void;
}) {
  const [first] = thread.messages;
  const more = useRef<HTMLButtonElement>(null);
  if (!first) return null;
  const where = whereFromMirror(session, thread);
  return (
    <li
      className="cm-row"
      aria-current={open || undefined}
      data-resolved={thread.resolved || undefined}
      onContextMenu={(e) => {
        e.preventDefault();
        openMenu(e);
      }}
    >
      <div
        className="cm-row-main"
        role="button"
        tabIndex={0}
        aria-label={`${first.author.name}: ${first.text}`}
        onClick={() => showThread(session, thread)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            showThread(session, thread);
          }
        }}
      >
        <div className="cm-message-head">
          <Avatar author={first.author} />
          <Byline author={first.author} at={first.at} />
        </div>
        <p className="cm-text cm-row-text">{first.text}</p>
        <p className="cm-row-meta">
          <span>{where}</span>
          {thread.detached && thread.label ? (
            <span className="cm-snippet">{thread.label}</span>
          ) : null}
          {thread.messages.length > 1 ? <span>{repliesLabel(thread)}</span> : null}
        </p>
        {thread.resolved && thread.resolvedBy ? (
          <p className="cm-resolved">Resolved by {thread.resolvedBy.name}</p>
        ) : null}
      </div>
      <div className="cm-row-actions">
        <IconButton
          icon={<CommentGlyph name={thread.resolved ? 'reopen' : 'resolve'} />}
          label={thread.resolved ? 'Reopen' : 'Resolve'}
          disabled={session.viewing}
          onClick={() => setResolved(session, thread.id, !thread.resolved)}
        />
        <IconButton
          ref={more}
          icon={<CommentGlyph name="more" />}
          label="Thread Options"
          onClick={() => {
            const r = more.current?.getBoundingClientRect();
            if (r) openMenu({ clientX: r.left, clientY: r.bottom });
          }}
        />
      </div>
      {open ? <ReplyBox session={session} thread={thread.id} /> : null}
    </li>
  );
}

export function CommentsPane({ session }: SlotProps) {
  const page = useCanvasView(session, selectPage);
  const { open, filter } = useCommentState(session);
  const menu = useContextMenu();
  const more = useRef<HTMLButtonElement>(null);
  const pageComments = usePageComments(session, page);
  const threads = useMemo(
    () =>
      pageComments
        .filter((t) => (filter === 'all' ? true : filter === 'active' ? !t.resolved : t.resolved))
        .map((thread, i) => ({ thread, i, at: lastActivity(thread) }))
        .toSorted((a, b) => b.at - a.at || b.i - a.i)
        .map((t) => t.thread),
    [pageComments, filter],
  );

  const rowMenu = (thread: ThreadView): MenuEntry[] => [
    { label: 'Copy Link to Comment', run: () => copyLink(session, thread.id) },
    { type: 'divider' },
    {
      label: DELETE_LABELS.thread,
      disabled: session.viewing,
      run: () => deleteThreads(session, 'thread', thread.id),
    },
  ];
  const deleteMenu: MenuEntry[] = [
    {
      label: DELETE_LABELS.all,
      disabled: session.viewing || pageComments.length === 0,
      run: () => deleteThreads(session, 'all'),
    },
    {
      label: DELETE_LABELS.resolved,
      disabled: session.viewing || !pageComments.some((t) => t.resolved),
      run: () => deleteThreads(session, 'resolved'),
    },
  ];

  return (
    <div className="cm-pane">
      <div className="cm-pane-head">
        <Select
          title="Filter"
          value={filter}
          options={FILTERS.map((f) => ({ value: f, label: FILTER_LABELS[f] }))}
          onChoose={(f: CommentFilter) => setCommentState(session, { filter: f })}
        />
        <IconButton
          ref={more}
          icon={<CommentGlyph name="more" />}
          label="Comment Options"
          onClick={() => {
            const r = more.current?.getBoundingClientRect();
            if (r) menu.open({ clientX: r.left, clientY: r.bottom }, deleteMenu);
          }}
        />
      </div>
      <ol className="cm-rows" aria-label="Threads">
        {threads.map((t) => (
          <Row
            key={t.id}
            session={session}
            thread={t}
            open={open === t.id}
            openMenu={(at) => menu.open(at, rowMenu(t))}
          />
        ))}
      </ol>
      {menu.element}
    </div>
  );
}
