// Comments as PowerPoint for the web has them (SLIDES-EDIT-014, SLIDES-RIBBON-008, `125-` to
// `130-`): the Review tab's comment commands, the Comments pane with its thread cards, and the
// selected thread's outline and speech bubble on the slide. Mentions, likes and Link to comment
// need accounts and are left out.
import type { CommentThread, Deck, ObjectView } from '@usual-office/core/slides';
import { memo, useState, useSyncExternalStore } from 'react';

import { currentAuthor } from '../../editor/comments/author.ts';
import { Button, Group, MenuButton, openPane, RibbonTab } from '../../editor/ribbon/controls.tsx';
import { Dropdown, MenuEntries, type MenuEntry, useDropdown } from '../../editor/ribbon/menu.tsx';
import { run, selectedObjects } from '../commands.ts';
import { useDeckVersion } from '../hooks.ts';
import { MarkAllAsRead, ProofingButton } from '../review/Review.tsx';
import type { SlidesBook } from '../slidesBook.ts';
import { type SlidesView, useView } from '../view.ts';
import { isBuiltIn } from '../../extensions/registry.ts';
import { BuiltIn } from '../../extensions/BuiltIn.tsx';

type Env = { book: SlidesBook; view: SlidesView };

/** The pane's state: the thread selected, and a new comment being written (its object). */
type PaneState = {
  selected?: string | undefined;
  draft?: { slide: string; shape?: string } | undefined;
};
// By view: each editor's pane is its own.
const states = new WeakMap<SlidesView, PaneState>();
// Shared by every editor on the page: the panes' state is kept by view; a change is news to all.
const listeners = new Set<() => void>();
let revision = 0;

function stateOf(view: SlidesView): PaneState {
  return states.get(view) ?? {};
}

function setState(view: SlidesView, next: PaneState): void {
  states.set(view, next);
  revision++;
  for (const l of listeners) l();
}

function usePaneState(view: SlidesView): PaneState {
  useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => revision,
  );
  return stateOf(view);
}

function threads(book: SlidesBook): CommentThread[] {
  try {
    return book.deck.comments();
  } catch {
    return [];
  }
}

/** The deck's threads in slide order, for Previous and Next. */
function inOrder(book: SlidesBook): CommentThread[] {
  const order = new Map(book.deck.summary().slides.map((s, i) => [s.id, i]));
  return threads(book).toSorted((a, b) => (order.get(a.slide) ?? 0) - (order.get(b.slide) ?? 0));
}

const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase())
    .join('') || '?';

function when(at: string | undefined): string {
  if (!at) return '';
  const date = new Date(at);
  if (Number.isNaN(date.getTime())) return '';
  const day = date.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' });
  const time = date.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
  return `${day} at ${time}`;
}

/** Shows a thread: its slide, its object selected, its card selected. */
function showThread(view: SlidesView, thread: CommentThread): void {
  view.set({
    slide: thread.slide,
    slides: [thread.slide],
    objects: thread.shape ? [thread.shape] : [],
    editing: undefined,
  });
  setState(view, { ...stateOf(view), selected: thread.id });
}

export function openComments(book: SlidesBook, view: SlidesView): void {
  openPane(
    {
      id: 'slides-comments',
      title: 'Comments',
      render: () => <CommentsPane book={book} view={view} />,
    },
    view.editor,
  );
}

/** A menu's New Comment, after a divider: none while a host replaces the built-in comments. */
export function commentEntries(book: SlidesBook, view: SlidesView): MenuEntry[] {
  if (!isBuiltIn(book.editor, 'usual-office.comments')) return [];
  return [
    { type: 'divider' },
    {
      label: 'New Comment',
      icon: 'insert:new-comment',
      shortcut: 'mod+shift+m',
      run: () => newComment(book, view),
    },
  ];
}

/** New Comment: a new card in the pane, on the selected object or the slide. */
export function newComment(book: SlidesBook, view: SlidesView): void {
  if (!isBuiltIn(book.editor, 'usual-office.comments')) return;
  const { slide } = view.state;
  if (!slide) return;
  const object = selectedObjects(book, view)[0];
  const shape = object?.id ?? view.state.editing?.id.split(':')[0];
  setState(view, { selected: undefined, draft: shape ? { slide, shape } : { slide } });
  openComments(book, view);
}

function deleteThreads(book: SlidesBook, view: SlidesView, list: CommentThread[]): void {
  if (!list.length) return;
  book.seal();
  run(
    book,
    list.map((t) => ({ type: 'deleteComment', comment: t.id })),
  );
  book.seal();
  setState(view, { ...stateOf(view), selected: undefined });
}

function Avatar({ name }: { name: string }) {
  return (
    <span className="sl-comment-avatar" aria-hidden="true">
      {initials(name)}
    </span>
  );
}

function TextBox({
  placeholder,
  disabled,
  initial = '',
  onSend,
  autoFocus,
}: {
  placeholder: string;
  disabled?: boolean;
  initial?: string;
  onSend: (text: string) => void;
  autoFocus?: boolean;
}) {
  const [text, setText] = useState(initial);
  const send = () => {
    if (!text.trim()) return;
    onSend(text.trim());
    setText('');
  };
  return (
    <div className="sl-comment-box">
      <textarea
        aria-label={placeholder}
        placeholder={placeholder}
        value={text}
        disabled={disabled}
        // oxlint-disable-next-line jsx-a11y/no-autofocus -- a new comment's box takes the keys
        autoFocus={autoFocus}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && (e.metaKey || e.ctrlKey || !e.shiftKey)) {
            e.preventDefault();
            send();
          }
          e.stopPropagation();
        }}
      />
      <button
        type="button"
        className="sl-comment-send"
        aria-label="Post comment"
        disabled={disabled || !text.trim()}
        onClick={send}
      >
        ➤
      </button>
    </div>
  );
}

function ThreadCard({
  book,
  view,
  thread,
  selected,
  busy,
}: Env & { thread: CommentThread; selected: boolean; busy: boolean }) {
  const menu = useDropdown();
  const [editing, setEditing] = useState(false);
  const first = thread.messages[0];
  const name = first?.author?.name ?? 'Author';
  if (thread.resolved)
    return (
      <article
        className="sl-comment-card"
        data-resolved=""
        aria-selected={selected}
        onClick={() => showThread(view, thread)}
      >
        <header className="sl-comment-resolved">
          <span>✓ Resolved</span>
          <button
            type="button"
            aria-label="Reopen"
            data-tip="Reopen"
            onClick={(e) => {
              e.stopPropagation();
              run(book, [{ type: 'resolveComment', comment: thread.id, resolved: false }]);
            }}
          >
            ↺
          </button>
          <button
            type="button"
            aria-label="Delete thread"
            data-tip="Delete thread"
            onClick={(e) => {
              e.stopPropagation();
              deleteThreads(book, view, [thread]);
            }}
          >
            🗑
          </button>
        </header>
        <div className="sl-comment-head">
          <Avatar name={name} />
          <span className="sl-comment-name">{name}</span>
        </div>
        <p className="sl-comment-text">{first?.text}</p>
      </article>
    );
  return (
    <article
      className="sl-comment-card"
      aria-selected={selected}
      onClick={() => {
        if (!selected) showThread(view, thread);
      }}
    >
      {thread.messages.map((m, i) => (
        <div key={m.id} className="sl-comment-message">
          <div className="sl-comment-head">
            <Avatar name={m.author?.name ?? 'Author'} />
            <span className="sl-comment-name">{m.author?.name ?? 'Author'}</span>
            {i === 0 && (
              <button
                type="button"
                className="sl-comment-more"
                aria-label="More thread actions"
                aria-haspopup="menu"
                onClick={(e) => {
                  e.stopPropagation();
                  menu.toggle(e.currentTarget);
                }}
              >
                ⋯
              </button>
            )}
          </div>
          {editing && i === 0 ? (
            <TextBox
              placeholder="Edit comment"
              initial={m.text}
              autoFocus
              onSend={(text) => {
                run(book, [{ type: 'editComment', comment: thread.id, text }]);
                setEditing(false);
              }}
            />
          ) : (
            <p className="sl-comment-text">{m.text}</p>
          )}
          {selected && <time className="sl-comment-time">{when(m.at)}</time>}
        </div>
      ))}
      {!thread.legacy && (
        <TextBox
          placeholder={busy ? 'Another comment is in progress' : '@mention or reply'}
          disabled={busy}
          onSend={(text) =>
            run(book, [{ type: 'replyComment', comment: thread.id, id: crypto.randomUUID(), text }])
          }
        />
      )}
      <Dropdown state={menu} label="Thread actions">
        {() => (
          <MenuEntries
            entries={[
              { label: 'Edit comment', run: () => setEditing(true) },
              {
                label: 'Resolve thread',
                disabled: thread.legacy,
                run: () =>
                  run(book, [{ type: 'resolveComment', comment: thread.id, resolved: true }]),
              },
              { label: 'Delete thread', run: () => deleteThreads(book, view, [thread]) },
            ]}
          />
        )}
      </Dropdown>
    </article>
  );
}

const newest = (list: CommentThread[]) =>
  list.toSorted((a, b) => (b.messages[0]?.at ?? '').localeCompare(a.messages[0]?.at ?? ''));

function CommentsPane({ book, view }: Env) {
  useDeckVersion(book);
  const slide = useView(view, (s) => s.slide);
  const state = usePaneState(view);
  const all = threads(book);
  const slides = book.deck.summary().slides;
  const number = new Map(slides.map((s, i) => [s.id, i + 1]));
  const here = newest(all.filter((t) => t.slide === slide));
  const others = slides
    .filter((s) => s.id !== slide)
    .map((s) => [s.id, newest(all.filter((t) => t.slide === s.id))] as const)
    .filter(([, list]) => list.length);
  const draft = state.draft;
  const card = (t: CommentThread) => (
    <ThreadCard
      key={t.id}
      book={book}
      view={view}
      thread={t}
      selected={state.selected === t.id}
      busy={!!draft}
    />
  );
  return (
    <div className="sl-comments">
      <div className="sl-comments-bar">
        <button type="button" className="sl-pane-button" onClick={() => newComment(book, view)}>
          New
        </button>
      </div>
      {draft && (
        <article className="sl-comment-card" data-draft="">
          <div className="sl-comment-head">
            <Avatar name={currentName()} />
            <span className="sl-comment-name">{currentName()}</span>
            <button
              type="button"
              className="sl-comment-more"
              aria-label="Discard comment"
              onClick={() => setState(view, { ...state, draft: undefined })}
            >
              ×
            </button>
          </div>
          <TextBox
            placeholder="@mention or comment"
            autoFocus
            onSend={(text) => {
              const id = crypto.randomUUID();
              book.seal();
              const ok = run(book, [
                {
                  type: 'addComment',
                  id,
                  slide: draft.slide,
                  ...(draft.shape ? { shape: draft.shape } : {}),
                  text,
                },
              ]);
              book.seal();
              setState(view, { selected: ok ? id : undefined, draft: undefined });
            }}
          />
        </article>
      )}
      {here.map(card)}
      {others.map(([id, list]) => (
        <section key={id} aria-label={`Slide ${number.get(id) ?? ''}`}>
          <h3 className="sl-comments-slide">{`Slide ${number.get(id) ?? ''}`}</h3>
          {list.map(card)}
        </section>
      ))}
    </div>
  );
}

const currentName = currentAuthor;

/** The selected thread's mark on the slide: its object outlined, a speech bubble at its top
 * right (the slide's, for a slide comment). */
export function CommentMarker({
  book,
  view,
  objects,
  z,
}: Env & { objects: readonly ObjectView[]; z: number }) {
  const state = usePaneState(view);
  const slide = useView(view, (s) => s.slide);
  const thread = state.selected ? threads(book).find((t) => t.id === state.selected) : undefined;
  if (!thread || thread.slide !== slide) return null;
  const object = thread.shape ? objects.find((o) => o.id === thread.shape) : undefined;
  const box = object ?? {
    x: thread.x ?? 0,
    y: thread.y ?? 0,
    width: 0,
    height: 0,
  };
  return (
    <>
      {object && (
        <div
          className="sl-comment-outline"
          style={{ left: box.x * z, top: box.y * z, width: box.width * z, height: box.height * z }}
        />
      )}
      <button
        type="button"
        className="sl-comment-marker"
        aria-label="Comment"
        style={{ left: (box.x + box.width) * z, top: box.y * z }}
        onPointerDown={(e) => e.stopPropagation()}
        onClick={() => openComments(book, view)}
      >
        <svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true">
          <path d="M3 4h18v12H9l-5 4v-4H3z" />
        </svg>
      </button>
    </>
  );
}

/** The Review tab (`148-`): Proofing ⌄, Mark All as Read and the comment commands; Check
 * Accessibility (Phase 5) and Show Changes (the hosted product's) are left out. */
export function CommentsGroup({ book, view }: Env) {
  useDeckVersion(book);
  const state = usePaneState(view);
  const list = inOrder(book);
  const at = list.findIndex((t) => t.id === state.selected);
  const go = (step: number) => {
    if (!list.length) return;
    const i = at < 0 ? (step > 0 ? 0 : list.length - 1) : (at + step + list.length) % list.length;
    const thread = list[i];
    if (!thread) return;
    showThread(view, thread);
    openComments(book, view);
  };
  const slide = view.state.slide;
  const selected = list.find((t) => t.id === state.selected);
  return (
    <Group name="Comments">
      <Button
        label="New Comment"
        icon="insert:new-comment"
        text
        onClick={() => newComment(book, view)}
      />
      <MenuButton
        label="Delete"
        icon="review:delete-comment"
        text
        disabled={!list.length}
        menu={() => [
          {
            label: 'Delete',
            disabled: !selected,
            run: () => (selected ? deleteThreads(book, view, [selected]) : undefined),
          },
          {
            label: 'Delete All Comments on Slide',
            run: () =>
              deleteThreads(
                book,
                view,
                list.filter((t) => t.slide === slide),
              ),
          },
          {
            label: 'Delete All Comments in Presentation',
            run: () => deleteThreads(book, view, list),
          },
          {
            label: 'Delete All Resolved Comments in Presentation',
            run: () =>
              deleteThreads(
                book,
                view,
                list.filter((t) => t.resolved),
              ),
          },
        ]}
      />
      <Button
        label="Previous"
        icon="review:previous-comment"
        text
        disabled={!list.length}
        onClick={() => go(-1)}
      />
      <Button
        label="Next"
        icon="review:next-comment"
        text
        disabled={!list.length}
        onClick={() => go(1)}
      />
      <MenuButton
        label="Show Comments"
        icon="review:show-comments"
        text
        menu={() => [{ label: 'Comments Pane', run: () => openComments(book, view) }]}
      />
    </Group>
  );
}

export function ReviewTab({ book, view }: Env) {
  return (
    <RibbonTab label="Review">
      <Group name="Proofing">
        <ProofingButton />
      </Group>
      <Group name="Activity">
        <MarkAllAsRead />
      </Group>
      <BuiltIn name="usual-office.comments">
        <CommentsGroup book={book} view={view} />
      </BuiltIn>
    </RibbonTab>
  );
}

/** A thumbnail's marker under its number: a bubble with the slide's open threads (`147-`). */
export const ThumbComments = memo(function ThumbComments({
  deck,
  slide,
  count,
}: {
  deck?: Deck;
  slide: string;
  count?: number;
}) {
  let open = count ?? 0;
  if (count === undefined && deck) {
    try {
      open = deck.comments(slide).filter((t) => !t.resolved).length;
    } catch {
      open = 0;
    }
  }
  if (!open) return null;
  return (
    <span
      className="sl-thumb-comments"
      aria-label={`${open} ${open === 1 ? 'comment' : 'comments'}`}
    >
      <svg viewBox="0 0 16 14" width="16" height="14" aria-hidden="true">
        <path d="M1 1h14v9H6l-4 3v-3H1z" />
      </svg>
      <span>{open}</span>
    </span>
  );
});
