// The comment card beside a cell, as Excel for the web's: each message under its author's
// initials, name and time; the thread's ✓ (Resolve thread) and ⋯; a reply box whose send and ✕
// buttons sit inside it. It shows the thread of the cell hovered, or else
// of the active cell; Insert comment opens it on the active cell to write a new thread, or a
// reply to the cell's open one. Escape closes it and gives the keyboard back to the cells. While
// the Comments pane is open, the threads are there: the card shows only for writing a new one.

import { type CellRef, type CommentThread, type DocRange, fromA1, toA1 } from '@usual-office/core';
import {
  type KeyboardEvent,
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';

import { type Editor, useEditor } from '../editor.tsx';
import type { Selection } from '../gridSelection.ts';
import { RibbonDialog } from '../ribbon/controls.tsx';
import { usePaneId } from '../ribbon/hosts.tsx';
import { IS_MAC } from '../ribbon/menu.tsx';
import { currentAuthor } from './author.ts';
import { COMMENTS_PANE } from './navigate.ts';
import { closeCommentRequest, openThreadAt, threadsOf, useCommentRequest } from './threads.ts';
import { commentTime } from './time.ts';
import './comments.css';

/** How long a hovered cell's card stays once the pointer leaves it, to reach the card. */
const HOVER_GRACE = 300;
/** The gap between the cell and its card. */
const GAP = 6;
/** The least space kept between the card and the window's edges. */
const MARGIN = 8;

const sameCell = (a: CellRef | undefined, b: CellRef | undefined) =>
  a !== undefined && b !== undefined && a.row === b.row && a.col === b.col;

/** A cell of the grid under the pointer, read from the cell drawn there. */
function cellUnder(target: EventTarget | null): CellRef | undefined {
  if (!(target instanceof Element)) return;
  const label = target.closest('.grid [role="gridcell"]')?.getAttribute('aria-label');
  return label ? fromA1(label) : undefined;
}

/** Puts the card beside its cell: on the right if it fits, else on the left; hidden when the
 * cell is out of the grid's view. */
function place(card: HTMLElement, at: CellRef) {
  const grid = document.querySelector<HTMLElement>('[role="grid"]');
  const label = toA1(at.row, at.col);
  const cell = grid?.querySelector<HTMLElement>(`[role="gridcell"][aria-label="${label}"]`);
  const view = grid?.getBoundingClientRect();
  const rect = cell?.getBoundingClientRect();
  if (
    rect === undefined ||
    view === undefined ||
    rect.bottom <= view.top ||
    rect.top >= view.bottom ||
    rect.right <= view.left ||
    rect.left >= view.right
  ) {
    card.style.visibility = 'hidden';
    return;
  }
  const { width, height } = card.getBoundingClientRect();
  const right = rect.right + GAP;
  const left =
    right + width <= innerWidth - MARGIN ? right : Math.max(MARGIN, rect.left - GAP - width);
  const top = Math.max(MARGIN, Math.min(rect.top, innerHeight - MARGIN - height));
  card.style.left = `${left}px`;
  card.style.top = `${top}px`;
  card.style.visibility = '';
}

export function CommentCard() {
  const editor = useEditor();
  const { active } = editor.selection;
  const request = useCommentRequest();
  const threads = threadsOf(editor);
  const inPane = usePaneId() === COMMENTS_PANE;
  const card = useRef<HTMLDivElement>(null);
  const [hover, setHover] = useState<CellRef>();
  // The cell whose card has the keyboard: it stays while the keyboard is in it.
  const [pinned, setPinned] = useState<CellRef>();
  // The selection whose card Escape closed: selecting again shows it again.
  const [dismissed, setDismissed] = useState<Selection>();
  // Another sheet shown: the cell hovered or pinned was on the one before, and is not this
  // sheet's cell of the same place.
  const [sheetOf, setSheetOf] = useState(editor.sheet);
  if (sheetOf !== editor.sheet) {
    setSheetOf(editor.sheet);
    setHover(undefined);
    setPinned(undefined);
  }
  // For the handlers below, which are set up once.
  const threadsNow = useRef(threads);
  const targetNow = useRef<CellRef>(undefined);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const onMove = (e: PointerEvent) => {
      clearTimeout(timer);
      if (e.target instanceof Element && card.current?.contains(e.target)) return;
      const at = cellUnder(e.target);
      if (at !== undefined && openThreadAt(threadsNow.current, at.row, at.col)) {
        setHover((was) => (sameCell(was, at) ? was : at));
        return;
      }
      timer = setTimeout(() => setHover(undefined), HOVER_GRACE);
    };
    // The grid's scroll, and the window's size, move the cell.
    const replace = () => {
      if (card.current !== null && targetNow.current !== undefined) {
        place(card.current, targetNow.current);
      }
    };
    document.addEventListener('pointermove', onMove);
    document.addEventListener('scroll', replace, true);
    window.addEventListener('resize', replace);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('pointermove', onMove);
      document.removeEventListener('scroll', replace, true);
      window.removeEventListener('resize', replace);
    };
  }, [card, threadsNow, targetNow]);

  // A request holds while the selection it was made on does.
  const requested = request?.selection === editor.selection ? request : undefined;
  const hasThread = (at: CellRef | undefined) =>
    at !== undefined && openThreadAt(threads, at.row, at.col) !== undefined;
  const shown = (): CellRef | undefined =>
    (hasThread(pinned) ? pinned : undefined) ??
    (hasThread(hover) ? hover : undefined) ??
    (hasThread(active) && dismissed !== editor.selection ? active : undefined);
  const target: CellRef | undefined = requested ?? (inPane ? undefined : shown());
  const thread = target && openThreadAt(threads, target.row, target.col);

  useLayoutEffect(() => {
    threadsNow.current = threads;
    targetNow.current = target;
    if (card.current !== null && target !== undefined) place(card.current, target);
  });

  if (target === undefined) return null;

  function close() {
    closeCommentRequest();
    setPinned(undefined);
    setHover(undefined);
    setDismissed(editor.selection);
    editor.focusGrid();
  }

  /** After posting: the card shows the cell's thread, and the cells have the keyboard. */
  function done() {
    closeCommentRequest();
    setPinned(undefined);
    editor.focusGrid();
  }

  return (
    <div
      ref={card}
      className="comment-card"
      role="dialog"
      aria-label="Comment"
      onFocus={() => setPinned(target)}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) setPinned(undefined);
      }}
      onKeyDown={(e) => {
        if (e.key !== 'Escape' || e.defaultPrevented) return;
        e.preventDefault();
        close();
      }}
    >
      {thread === undefined ? (
        <NewComment
          key={`new:${target.row}:${target.col}`}
          editor={editor}
          at={{ row: target.row, col: target.col }}
          onDone={done}
          onCancel={close}
        />
      ) : (
        <Thread
          key={thread.id}
          editor={editor}
          thread={thread}
          focusReply={requested?.n}
          onDone={done}
          onCancel={() => (requested === undefined ? editor.focusGrid() : close())}
        />
      )}
    </div>
  );
}

/** A new thread: on a cell, or on a page's element (at row 0, column 0: decision 0024). */
export function NewComment({
  editor,
  at,
  author = currentAuthor(),
  onDone,
  onCancel,
}: {
  editor: Editor;
  at: (CellRef & { element?: string }) | DocRange;
  author?: string;
  onDone: (id: string) => void;
  onCancel: () => void;
}) {
  return (
    <div className="comment-message">
      <Byline author={author} />
      <Composer
        label="Comment"
        submit="Comment"
        placeholder="Start a conversation"
        focus={1}
        onCancel={onCancel}
        onSubmit={(text) => {
          const id = crypto.randomUUID();
          const applied = editor.apply({
            type: 'addComment',
            sheet: editor.sheet,
            ...at,
            id,
            author,
            text,
            at: Date.now(),
          });
          if (applied) onDone(id);
        }}
      />
    </div>
  );
}

export function Thread({
  editor,
  thread,
  author = currentAuthor(),
  focusReply,
  onDone,
  onCancel,
}: {
  editor: Editor;
  thread: CommentThread;
  author?: string;
  /** Set when Insert comment asked to reply: the reply box takes the keyboard. */
  focusReply: number | undefined;
  onDone: () => void;
  onCancel: () => void;
}) {
  const [confirming, setConfirming] = useState(false);
  return (
    <>
      {thread.messages.map((message, i) => (
        <Message
          key={message.id}
          editor={editor}
          message={message}
          first={i === 0}
          onResolve={() => {
            if (editor.apply({ type: 'resolveThread', thread: thread.id, resolved: true })) {
              onDone();
            }
          }}
          onDelete={() => {
            if (i === 0) setConfirming(true);
            else {
              editor.apply({ type: 'deleteComment', id: message.id });
              editor.focusGrid();
            }
          }}
        />
      ))}
      <div className="comment-reply">
        <Composer
          label="Reply"
          submit="Reply"
          collapsed
          focus={focusReply}
          onCancel={onCancel}
          onSubmit={(text) => {
            const applied = editor.apply({
              type: 'replyComment',
              thread: thread.id,
              id: crypto.randomUUID(),
              author,
              text,
              at: Date.now(),
            });
            if (applied) onDone();
          }}
        />
      </div>
      {confirming ? (
        <ConfirmDelete
          onClose={(remove) => {
            setConfirming(false);
            if (remove) editor.apply({ type: 'deleteComment', id: thread.id });
            // Once the dialog is gone: closing, it gives the keyboard back to where it was.
            requestAnimationFrame(() => editor.focusGrid());
          }}
        />
      ) : null}
    </>
  );
}

/** Office's colours for people's initials, one picked by the name. */
const AVATAR_COLORS = ['#0f7c41', '#0f6cbd', '#8764b8', '#c239b3', '#ca5010', '#038387', '#4f6bed'];

/** A name's initials, as Office shows them: its first two words' first letters. */
export function initials(name: string) {
  const words = name.trim().split(/\s+/).filter(Boolean);
  const letters = words.length > 1 ? [words[0], words.at(-1)] : [words[0]];
  return letters.map((w) => w?.charAt(0).toLocaleUpperCase() ?? '').join('');
}

function avatarColor(name: string) {
  let hash = 0;
  for (const c of name) hash = (hash * 31 + (c.codePointAt(0) ?? 0)) >>> 0;
  return AVATAR_COLORS[hash % AVATAR_COLORS.length];
}

function Byline({ author, children }: { author: string; children?: ReactNode }) {
  return (
    <div className="comment-byline">
      <span
        className="comment-avatar"
        aria-hidden="true"
        style={{ background: avatarColor(author) }}
      >
        {initials(author)}
      </span>
      <span className="comment-who">
        <span className="comment-author">{author}</span>
        {children}
      </span>
    </div>
  );
}

function Message({
  editor,
  message,
  first,
  onResolve,
  onDelete,
}: {
  editor: Editor;
  message: CommentThread['messages'][number];
  first: boolean;
  onResolve: () => void;
  onDelete: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const shown = new Date(message.at);
  return (
    <div className="comment-message" role="article">
      <div className="comment-head">
        <Byline author={message.author}>
          <time className="comment-time" dateTime={shown.toISOString()}>
            {commentTime(message.at)}
          </time>
        </Byline>
        <div className="comment-actions">
          {first ? (
            <button
              type="button"
              className="comment-icon"
              aria-label="Resolve thread"
              title="Resolve thread"
              onClick={onResolve}
            >
              <CommentGlyph name="resolve" />
            </button>
          ) : null}
          <MoreMenu first={first} onEdit={() => setEditing(true)} onDelete={onDelete} />
        </div>
      </div>
      {editing ? (
        <Composer
          label="Edit comment"
          submit="Save"
          initial={message.text}
          focus={1}
          onCancel={() => setEditing(false)}
          onSubmit={(text) => {
            const applied =
              text === message.text ||
              editor.apply({ type: 'editComment', id: message.id, text, at: Date.now() });
            if (applied) {
              setEditing(false);
              editor.focusGrid();
            }
          }}
        />
      ) : (
        <p className="comment-text">{message.text}</p>
      )}
    </div>
  );
}

function MoreMenu({
  first,
  onEdit,
  onDelete,
}: {
  /** The thread's first message: deleting it deletes the thread. */
  first: boolean;
  onEdit: () => void;
  onDelete: () => void;
}) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    if (open) menu.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
  }, [open]);

  function choose(run: () => void) {
    setOpen(false);
    run();
  }

  function onKey(e: KeyboardEvent<HTMLDivElement>) {
    const items = Array.from(e.currentTarget.querySelectorAll<HTMLElement>('[role="menuitem"]'));
    const at = items.findIndex((item) => item === document.activeElement);
    if (e.key === 'Escape') {
      // The menu closes; the card stays.
      e.preventDefault();
      setOpen(false);
      button.current?.focus();
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      items[(at + (e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length]?.focus();
    }
  }

  return (
    <div
      className="comment-more"
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) setOpen(false);
      }}
    >
      <button
        ref={button}
        type="button"
        className="comment-icon"
        aria-label="More options"
        title="More thread actions"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((was) => !was)}
      >
        <CommentGlyph name="more" />
      </button>
      {open ? (
        <div
          ref={menu}
          className="comment-menu"
          role="menu"
          aria-label="More options"
          onKeyDown={onKey}
        >
          <button type="button" role="menuitem" tabIndex={-1} onClick={() => choose(onEdit)}>
            Edit comment
          </button>
          <button type="button" role="menuitem" tabIndex={-1} onClick={() => choose(onDelete)}>
            {first ? 'Delete thread' : 'Delete comment'}
          </button>
        </div>
      ) : null}
    </div>
  );
}

/**
 * A text box with its buttons. `collapsed` (the reply box) shows the buttons only while it has
 * the keyboard or some text. A new value of `focus` gives it the keyboard.
 */
function Composer({
  label,
  submit,
  placeholder,
  initial = '',
  collapsed = false,
  focus,
  onSubmit,
  onCancel,
}: {
  label: string;
  submit: string;
  placeholder?: string;
  initial?: string;
  collapsed?: boolean;
  focus?: number | undefined;
  onSubmit: (text: string) => void;
  onCancel: () => void;
}) {
  const [text, setText] = useState(initial);
  const [focused, setFocused] = useState(false);
  const box = useRef<HTMLTextAreaElement>(null);
  const empty = text.trim() === '';

  // After the card is placed: a card out of sight cannot take the keyboard.
  useEffect(() => {
    if (focus === undefined) return;
    const el = box.current;
    el?.focus();
    el?.setSelectionRange(el.value.length, el.value.length);
  }, [focus]);

  function post() {
    if (empty) return;
    onSubmit(text.trim());
    setText('');
  }

  return (
    <div
      className="comment-composer"
      data-focused={focused || undefined}
      onFocus={() => setFocused(true)}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) setFocused(false);
      }}
    >
      <textarea
        ref={box}
        aria-label={label}
        placeholder={placeholder ?? label}
        rows={1}
        value={text}
        onChange={(e) => setText(e.currentTarget.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
            e.preventDefault();
            post();
          }
        }}
      />
      {collapsed && !focused && empty ? null : (
        <div className="comment-buttons">
          <button
            type="button"
            className="comment-icon"
            aria-label="Cancel"
            title="Cancel"
            onClick={() => {
              setText(initial);
              onCancel();
            }}
          >
            <CommentGlyph name="cancel" />
          </button>
          <button
            type="button"
            className="comment-icon comment-send"
            aria-label={submit}
            title={`${submit === 'Save' ? 'Save' : `Post ${submit.toLowerCase()}`} (${IS_MAC ? '⌘' : 'Ctrl'}+Enter)`}
            disabled={empty}
            onClick={post}
          >
            <CommentGlyph name="send" />
          </button>
        </div>
      )}
    </div>
  );
}

/** Excel's question before a whole thread goes, as its other dialogs. */
function ConfirmDelete({ onClose }: { onClose: (remove: boolean) => void }) {
  return (
    // Its keys are its own: Escape cancels it, not the card around it.
    <div onKeyDown={(e) => e.stopPropagation()}>
      <RibbonDialog
        title="Delete comment thread"
        action="Delete"
        className="comment-confirm"
        close={() => onClose(false)}
        submit={() => onClose(true)}
      >
        <p className="x-dialog-note">Delete this comment thread?</p>
      </RibbonDialog>
    </div>
  );
}

/** The card's glyphs, Fluent's 20px regular icons: Resolve (✓ in a circle), ⋯, ✕ and send. */
function CommentGlyph({ name }: { name: 'resolve' | 'more' | 'cancel' | 'send' }) {
  const paths = {
    resolve: (
      <>
        <circle cx="10" cy="10" r="7.5" fill="none" stroke="currentColor" />
        <path d="M6.75 10.25l2.25 2.25 4.25-4.75" fill="none" stroke="currentColor" />
      </>
    ),
    more: (
      <>
        <circle cx="4.5" cy="10" r="1.25" fill="currentColor" />
        <circle cx="10" cy="10" r="1.25" fill="currentColor" />
        <circle cx="15.5" cy="10" r="1.25" fill="currentColor" />
      </>
    ),
    cancel: <path d="M5.5 5.5l9 9m0-9l-9 9" fill="none" stroke="currentColor" />,
    send: (
      <path
        d="M3.5 3.6L17 10 3.5 16.4l1.9-6.4zM5.4 10H11"
        fill="none"
        stroke="currentColor"
        strokeLinejoin="round"
      />
    ),
  };
  return (
    <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true">
      {paths[name]}
    </svg>
  );
}
