// A thread's card (CANVAS-COMMENT-009, -010): its messages oldest first, each with Edit and
// Delete, a reply box that keeps the focus after posting and keeps a draft that failed, Resolve
// or Reopen, and the thread's menu (Copy Link to Comment, Delete Thread). The stage's popover,
// the pane's open row and the player's layer show it.

import type { Author, ThreadView } from '@usual-office/core/canvas';
import { type KeyboardEvent, useEffect, useRef, useState, useSyncExternalStore } from 'react';

import { showToast } from '../../editor/toast.tsx';
import type { MenuEntry } from '../../editor/ribbon/menu.tsx';
import type { CanvasSession } from '../session.ts';
import { useContextMenu } from '../shell/ContextMenu.tsx';
import { IconButton } from '../ui/index.ts';
import {
  commentAddress,
  deleteMessage,
  deleteThreads,
  editMessage,
  reply,
  setResolved,
} from './commands.ts';
import { CommentGlyph } from './glyphs.tsx';
import { MAX_TEXT, authorColor, initialsOf, messageTime, relativeTime } from './logic.ts';
import './comments.css';

/** Enter posts (not while an input method composes); Shift+Enter is a new line. */
export function postKey(e: KeyboardEvent<HTMLTextAreaElement>, post: () => void) {
  if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing) return;
  e.preventDefault();
  post();
}

export function Avatar({ author, size = 24 }: { author: Author; size?: number }) {
  return (
    <span
      className="cm-avatar"
      aria-hidden="true"
      style={{ background: authorColor(author.id), width: size, height: size }}
    >
      {initialsOf(author.name)}
    </span>
  );
}

/** The minute, ticking while any byline is shown: one timer for them all. */
const minute = {
  now: Date.now(),
  listeners: new Set<() => void>(),
  timer: undefined as ReturnType<typeof setInterval> | undefined,
  subscribe(listener: () => void) {
    // The first byline in a while reads the time afresh.
    if (minute.listeners.size === 0) minute.now = Date.now();
    minute.listeners.add(listener);
    minute.timer ??= setInterval(() => {
      minute.now = Date.now();
      for (const l of minute.listeners) l();
    }, 30_000);
    return () => {
      minute.listeners.delete(listener);
      if (minute.listeners.size === 0 && minute.timer !== undefined) {
        clearInterval(minute.timer);
        minute.timer = undefined;
      }
    };
  },
};

export function Byline({ author, at }: { author: Author; at: number }) {
  const now = useSyncExternalStore(minute.subscribe, () => minute.now);
  return (
    <span className="cm-byline">
      <span className="cm-name">{author.name}</span>
      {author.kind === 'agent' ? (
        <span className="cm-agent" title="Agent" aria-label="Agent">
          <CommentGlyph name="agent" size={12} />
        </span>
      ) : null}
      <time className="cm-time" dateTime={new Date(at).toISOString()} title={messageTime(at)}>
        {relativeTime(at, now)}
      </time>
    </span>
  );
}

/** Copy Link to Comment (CANVAS-COMMENT-012). */
export function copyLink(session: CanvasSession, thread: string) {
  void navigator.clipboard
    ?.writeText(commentAddress(session, thread))
    .then(() => showToast('Link copied.', session.editor))
    .catch(() => undefined);
}

export function threadMenu(
  session: CanvasSession,
  thread: ThreadView,
  closed: () => void,
): MenuEntry[] {
  return [
    { label: 'Copy Link to Comment', run: () => copyLink(session, thread.id) },
    { type: 'divider' },
    {
      label: 'Delete Thread',
      disabled: session.viewing,
      run: () => {
        if (deleteThreads(session, 'thread', thread.id)) closed();
      },
    },
  ];
}

/** A reply box: Enter posts and keeps the focus; a refused post keeps the draft. */
export function ReplyBox({
  session,
  thread,
  autoFocus,
}: {
  session: CanvasSession;
  thread: string;
  autoFocus?: boolean;
}) {
  const [draft, setDraft] = useState('');
  const post = () => {
    if (reply(session, thread, draft)) setDraft('');
  };
  return (
    <div className="cm-reply">
      <textarea
        aria-label="Reply"
        placeholder="Reply"
        rows={1}
        value={draft}
        maxLength={MAX_TEXT}
        disabled={session.viewing}
        autoFocus={autoFocus}
        onChange={(e) => setDraft(e.currentTarget.value)}
        onKeyDown={(e) => {
          // Escape goes on: it closes the thread.
          if (e.key === 'Escape') return;
          e.stopPropagation();
          postKey(e, post);
        }}
      />
      {draft.trim() ? (
        <IconButton
          className="cm-send"
          icon={<CommentGlyph name="send" />}
          label="Reply"
          onPointerDown={(e) => e.preventDefault()}
          onClick={post}
        />
      ) : null}
    </div>
  );
}

function Message({
  session,
  message,
  openMenu,
  editing,
  stopEditing,
}: {
  session: CanvasSession;
  message: ThreadView['messages'][number];
  openMenu: (at: { clientX: number; clientY: number }) => void;
  editing: boolean;
  stopEditing: () => void;
}) {
  const [text, setText] = useState(message.text);
  const more = useRef<HTMLButtonElement>(null);
  return (
    <li className="cm-message">
      <div className="cm-message-head">
        <Avatar author={message.author} />
        <Byline author={message.author} at={message.at} />
        {session.viewing ? null : (
          <IconButton
            ref={more}
            className="cm-more"
            icon={<CommentGlyph name="more" />}
            label="Message Options"
            onClick={() => {
              const r = more.current?.getBoundingClientRect();
              if (r) openMenu({ clientX: r.left, clientY: r.bottom });
            }}
          />
        )}
      </div>
      {editing ? (
        <textarea
          className="cm-edit"
          aria-label="Edit message"
          value={text}
          maxLength={MAX_TEXT}
          autoFocus
          onFocus={(e) => e.currentTarget.select()}
          onChange={(e) => setText(e.currentTarget.value)}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === 'Escape') {
              setText(message.text);
              stopEditing();
              return;
            }
            postKey(e, () => {
              if (text === message.text || editMessage(session, message.id, text)) stopEditing();
            });
          }}
          onBlur={stopEditing}
        />
      ) : (
        <p className="cm-text">
          {message.text}
          {message.editedAt === undefined ? null : <span className="cm-edited"> (edited)</span>}
        </p>
      )}
    </li>
  );
}

export function ThreadCard({
  session,
  thread,
  onClose,
  className,
}: {
  session: CanvasSession;
  thread: ThreadView;
  /** Shown as a close button; also called when the thread is deleted. */
  onClose?: (() => void) | undefined;
  className?: string;
}) {
  const menu = useContextMenu();
  const [editing, setEditing] = useState<string>();
  const list = useRef<HTMLOListElement>(null);
  const more = useRef<HTMLButtonElement>(null);
  const closed = () => onClose?.();
  const count = thread.messages.length;
  // Scrolled to the newest message, and again when one is added.
  useEffect(() => {
    const el = list.current;
    if (el && count > 0) el.scrollTop = el.scrollHeight;
  }, [count]);

  const messageMenu = (message: ThreadView['messages'][number], first: boolean): MenuEntry[] => [
    { label: 'Edit', run: () => setEditing(message.id) },
    {
      label: 'Delete',
      run: () => {
        if (deleteMessage(session, message.id) && first) closed();
      },
    },
  ];

  return (
    <section
      className={className ? `cm-card ${className}` : 'cm-card'}
      aria-label="Thread"
      data-resolved={thread.resolved || undefined}
    >
      <header className="cm-card-head">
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
            if (r)
              menu.open(
                { clientX: r.left, clientY: r.bottom },
                threadMenu(session, thread, closed),
              );
          }}
        />
        {onClose ? (
          <IconButton icon={<CommentGlyph name="close" />} label="Close" onClick={onClose} />
        ) : null}
      </header>
      {thread.resolved && thread.resolvedBy ? (
        <p className="cm-resolved">Resolved by {thread.resolvedBy.name}</p>
      ) : null}
      <ol className="cm-messages" ref={list}>
        {thread.messages.map((m, i) => (
          <Message
            key={m.id}
            session={session}
            message={m}
            editing={editing === m.id}
            stopEditing={() => setEditing(undefined)}
            openMenu={(at) => menu.open(at, messageMenu(m, i === 0))}
          />
        ))}
      </ol>
      <ReplyBox session={session} thread={thread.id} autoFocus />
      {menu.element}
    </section>
  );
}
