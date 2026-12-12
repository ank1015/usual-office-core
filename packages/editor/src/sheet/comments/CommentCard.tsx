import { type CellRef, type CommentThread, fromA1, toA1 } from '@usual-office/core/sheets';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';

import { useFileInfo } from '../../editor/fileInfo.ts';
import { useRoute } from '../../host.tsx';
import { linkTo } from '../../host.tsx';
import { type Editor, useEditor, useEditorSelector } from '../editor.tsx';
import type { Selection } from '../gridSelection.ts';
import { Icon } from '../../editor/ribbon/Icon.tsx';
import {
  Dropdown,
  IS_MAC,
  type MenuEntry,
  MenuEntries,
  useDropdown,
} from '../../editor/ribbon/menu.tsx';
import { currentAuthor } from '../../editor/comments/author.ts';
import { openCommentsPane } from './CommentsPane.tsx';
import { COMMENTS_PANE } from './navigate.ts';
import {
  closeCommentRequest,
  openThreadAt,
  threadAt,
  threadsOf,
  useCommentRequest,
} from './threads.ts';
import { commentTime } from './time.ts';
import '../../ui/comments.css';
import './comments.css';
import { usePaneId } from '../ribbon/hosts.tsx';
import { showToast } from '../toast.tsx';
import { hostIn, surfaceOf } from '../scope.ts';
import { eventTarget, isEventIn, listenInShadow } from '../../shadow.ts';

/** How long a hovered cell's card stays once the pointer leaves it, to reach the card. */
const HOVER_GRACE = 300;
/** The gap between the cell and its card. */
const GAP = 6;
/** The least space kept between the card and the window's edges. */
const MARGIN = 8;

const sameCell = (a: CellRef | undefined, b: CellRef | undefined) =>
  a !== undefined && b !== undefined && a.row === b.row && a.col === b.col;

/** A cell of the grid under the pointer, read from the cell drawn there. */
/** The cell under the pointer, if it is one of this editor's (in `surface`). */
function cellUnder(target: EventTarget | null, surface: Node): CellRef | undefined {
  if (!(target instanceof Element) || !surface.contains(target)) return;
  const label = target.closest('.grid [role="gridcell"]')?.getAttribute('aria-label');
  return label ? fromA1(label) : undefined;
}

/** Puts the card beside its cell: on the right if it fits, else on the left; hidden when the
 * cell is out of the grid's view. */
function place(card: HTMLElement, at: CellRef) {
  // This editor's grid, not another's on the page.
  const grid = (card.closest('.uo-editor') ?? document).querySelector<HTMLElement>('[role="grid"]');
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

export function CommentCard({ pending }: { pending: boolean }) {
  const request = useCommentRequest();
  const route = useRoute();
  const file = useFileInfo();
  const routeAnchor = route.page === 'doc' && route.id === file?.id ? route.at : undefined;
  const hasThreads = useEditorSelector((e) => threadsOf(e).length > 0);
  if (!hasThreads && request === undefined && !routeAnchor?.startsWith('comment:')) return null;
  return <CommentCardActive pending={pending} />;
}

function CommentCardActive({ pending }: { pending: boolean }) {
  const editor = useEditor();
  const { active } = editor.selection;
  const request = useCommentRequest();
  const threads = threadsOf(editor);
  const inPane = usePaneId() === COMMENTS_PANE;
  const route = useRoute();
  const file = useFileInfo();
  const routeAnchor = route.page === 'doc' && route.id === file?.id ? route.at : undefined;
  const linked = routeAnchor?.startsWith('comment:')
    ? threads.find((t) => t.id === routeAnchor.slice(8))
    : undefined;
  const visited = useRef<string>(undefined);
  const { goToCell, focusGrid } = editor;
  useEffect(() => {
    if (routeAnchor === undefined) visited.current = undefined;
    if (pending || !linked || visited.current === routeAnchor || !goToCell.current) return;
    visited.current = routeAnchor;
    closeCommentRequest(editor.scope);
    openCommentsPane(editor.scope, linked.id);
    goToCell.current({ row: linked.row, col: linked.col });
    focusGrid();
  }, [routeAnchor, linked, pending, goToCell, focusGrid, visited, editor.scope]);
  const card = useRef<HTMLDivElement>(null);
  const [hover, setHover] = useState<CellRef>();
  // The cell whose card has the keyboard: it stays while the keyboard is in it.
  const [pinned, setPinned] = useState<CellRef>();
  // The selection whose card Escape closed: selecting again shows it again.
  const [dismissed, setDismissed] = useState<Selection>();
  // Another sheet shown: the cell hovered or pinned was on the one before, and is not this
  // sheet's cell of the same place.
  const [selectionOf, setSelectionOf] = useState(editor.selection);
  const [sheetOf, setSheetOf] = useState(editor.sheet);
  if (sheetOf !== editor.sheet || selectionOf !== editor.selection) {
    setSelectionOf(editor.selection);
    setSheetOf(editor.sheet);
    setHover(undefined);
    setPinned(undefined);
  }
  const { scope } = editor;
  // For the handlers below, which are set up once.
  const threadsNow = useRef(threads);
  const targetNow = useRef<CellRef>(undefined);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const onMove = (e: PointerEvent) => {
      clearTimeout(timer);
      if (isEventIn(card.current, e)) return;
      const at = cellUnder(eventTarget(e), surfaceOf(scope));
      if (at !== undefined && threadAt(threadsNow.current, at.row, at.col)) {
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
    const unlisten = listenInShadow(surfaceOf(scope), 'scroll', replace, true);
    window.addEventListener('resize', replace);
    return () => {
      clearTimeout(timer);
      unlisten();
      document.removeEventListener('pointermove', onMove);
      document.removeEventListener('scroll', replace, true);
      window.removeEventListener('resize', replace);
    };
  }, [card, threadsNow, targetNow, scope]);

  // A request holds while the selection it was made on does.
  const requested = request?.selection === editor.selection ? request : undefined;
  const hasThread = (at: CellRef | undefined) =>
    at !== undefined && threadAt(threads, at.row, at.col) !== undefined;
  const shown = (): CellRef | undefined =>
    (hasThread(pinned) ? pinned : undefined) ??
    (hasThread(hover) ? hover : undefined) ??
    (hasThread(active) && dismissed !== editor.selection ? active : undefined);
  const target: CellRef | undefined = requested ?? (inPane ? undefined : shown());
  const thread =
    target &&
    (requested
      ? openThreadAt(threads, target.row, target.col)
      : threadAt(threads, target.row, target.col));

  useLayoutEffect(() => {
    threadsNow.current = threads;
    targetNow.current = target;
    if (card.current !== null && target !== undefined) place(card.current, target);
  });

  if (target === undefined) return null;

  function close() {
    closeCommentRequest(editor);
    setPinned(undefined);
    setHover(undefined);
    setDismissed(editor.selection);
    editor.focusGrid();
  }

  /** After posting: the card shows the cell's thread, and the cells have the keyboard. */
  function done() {
    closeCommentRequest(editor);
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
          at={target}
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
  onDone,
  onCancel,
}: {
  editor: Editor;
  at: CellRef & { element?: string };
  onDone: () => void;
  onCancel: () => void;
}) {
  const author = currentAuthor();
  return (
    <div className="comment-message">
      <div className="comment-head">
        <Byline author={author} />
        {at.element === undefined ? <Address at={at} /> : null}
      </div>
      <Composer
        label="Comment"
        submit="Comment"
        placeholder="@mention or comment"
        focus={1}
        onCancel={onCancel}
        onSubmit={(text) => {
          const applied = editor.apply({
            type: 'addComment',
            sheet: editor.sheet,
            row: at.row,
            col: at.col,
            ...(at.element === undefined ? {} : { element: at.element }),
            id: crypto.randomUUID(),
            author,
            text,
            at: Date.now(),
          });
          if (applied) onDone();
        }}
      />
    </div>
  );
}

export function Thread({
  editor,
  thread,
  focusReply,
  showTimestamp = true,
  onDone,
  onCancel,
}: {
  editor: Editor;
  thread: CommentThread;
  /** Set when Insert comment asked to reply: the reply box takes the keyboard. */
  focusReply: number | undefined;
  showTimestamp?: boolean;
  onDone: () => void;
  onCancel: () => void;
}) {
  const file = useFileInfo();

  function setResolved(resolved: boolean) {
    if (!editor.apply({ type: 'resolveThread', thread: thread.id, resolved })) return;
    onDone();
  }

  async function copyLink() {
    if (!file) return;
    const link = linkTo(hostIn(editor), {
      book: file.book,
      id: file.id,
      at: `comment:${thread.id}`,
    });
    try {
      await navigator.clipboard.writeText(link);
      showToast(editor, 'Comment link copied');
    } catch {
      showToast(editor, 'Could not copy the comment link');
    }
  }

  function remove(id: string) {
    if (editor.apply({ type: 'deleteComment', id })) onDone();
  }

  if (thread.resolved) {
    const [first, ...replies] = thread.messages;
    if (!first) return null;
    return (
      <div className="comment-resolved">
        <div className="comment-head comment-resolved-header">
          <strong>
            <CommentGlyph name="resolve" /> Resolved
          </strong>
          <div className="comment-actions">
            <button
              type="button"
              className="comment-icon"
              aria-label="Link to comment"
              title="Link to comment"
              onClick={() => void copyLink()}
            >
              <Icon icon="insert:link" size={16} />
            </button>
            <button
              type="button"
              className="comment-icon"
              aria-label="Reopen thread"
              title="Reopen thread"
              onClick={() => setResolved(false)}
            >
              <Icon icon="undo" size={16} />
            </button>
            <button
              type="button"
              className="comment-icon"
              aria-label="Delete thread"
              title="Delete thread"
              onClick={() => remove(thread.id)}
            >
              <Icon icon="review:delete-comment" size={16} />
            </button>
          </div>
        </div>
        <div className="comment-message">
          <div className="comment-head">
            <Byline author={first.author} muted />
            <Address at={thread} />
          </div>
          <p className="comment-text">{first.text}</p>
          {replies.length > 0 ? (
            <p className="comment-text comment-time">
              {replies.length} more {replies.length === 1 ? 'reply' : 'replies'}
            </p>
          ) : null}
        </div>
      </div>
    );
  }

  return (
    <>
      {thread.messages.map((message, i) => (
        <Message
          key={message.id}
          editor={editor}
          message={message}
          at={i === 0 ? thread : undefined}
          showTimestamp={showTimestamp}
          actions={
            i === 0
              ? {
                  link: () => void copyLink(),
                  resolve: () => setResolved(true),
                  remove: () => remove(thread.id),
                }
              : { remove: () => remove(message.id) }
          }
        />
      ))}
      <div className="comment-reply">
        <Composer
          label="Reply"
          submit="Reply"
          placeholder="@mention or reply"
          collapsed
          focus={focusReply}
          onCancel={onCancel}
          onSubmit={(text) => {
            const applied = editor.apply({
              type: 'replyComment',
              thread: thread.id,
              id: crypto.randomUUID(),
              author: currentAuthor(),
              text,
              at: Date.now(),
            });
            if (applied) onDone();
          }}
        />
      </div>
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

function Byline({ author, muted = false }: { author: string; muted?: boolean }) {
  return (
    <div className="comment-byline">
      <span
        className="comment-avatar"
        aria-hidden="true"
        style={{ background: muted ? '#737373' : avatarColor(author) }}
      >
        {initials(author)}
      </span>
      <span className="comment-who">
        <span className="comment-author">{author}</span>
      </span>
    </div>
  );
}

function Address({ at }: { at: CellRef }) {
  return <span className="comment-address">{toA1(at.row, at.col)}</span>;
}

function CommentTimestamp({ at }: { at: number }) {
  const date = new Date(at);
  if (!Number.isFinite(date.getTime())) return null;
  return (
    <time className="comment-time" dateTime={date.toISOString()}>
      {commentTime(at)}
    </time>
  );
}

function Message({
  editor,
  message,
  at,
  showTimestamp,
  actions,
}: {
  editor: Editor;
  message: CommentThread['messages'][number];
  at: CellRef | undefined;
  showTimestamp: boolean;
  actions: { link?: () => void; resolve?: () => void; remove: () => void };
}) {
  const [editing, setEditing] = useState(false);
  const items: MenuEntry[] = [
    ...(actions.link ? [{ label: 'Link to comment', icon: 'insert:link', run: actions.link }] : []),
    { label: 'Edit comment', icon: 'insert:edit-text', run: () => setEditing(true) },
    ...(actions.resolve
      ? [{ label: 'Resolve thread', icon: <CommentGlyph name="resolve" />, run: actions.resolve }]
      : []),
    {
      label: at ? 'Delete thread' : 'Delete comment',
      icon: 'review:delete-comment',
      run: actions.remove,
    },
  ];
  return (
    <div className="comment-message" role="article">
      <div className="comment-head">
        <Byline author={message.author} />
        <div className="comment-actions">
          {at ? <Address at={at} /> : null}
          <MoreMenu actions={items} />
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
        <>
          <p className="comment-text">{message.text}</p>
          {showTimestamp ? <CommentTimestamp at={message.at} /> : null}
        </>
      )}
    </div>
  );
}

function MoreMenu({ actions }: { actions: MenuEntry[] }) {
  const menu = useDropdown();
  return (
    <>
      <button
        type="button"
        className="comment-icon"
        aria-label="More options"
        title="More thread actions"
        aria-haspopup="menu"
        aria-expanded={menu.open}
        onClick={(event) => menu.toggle(event.currentTarget)}
      >
        <CommentGlyph name="more" />
      </button>
      <Dropdown state={menu} label="More options">
        {() => <MenuEntries entries={actions} />}
      </Dropdown>
    </>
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
