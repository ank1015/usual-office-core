// Comments on a page's elements (decision 0024): the request to write one (Review's New Comment,
// the selected element's Comment, a comment mark clicked), the Comments pane's list of the page's
// open threads, each with the element it is on, and the marks the page draws on the elements
// that have one. The cards are the cells' (`CommentCard.tsx`), and so are their changes.

import type { CommentThread, Workbook } from '@usual-office/core';
import { type PointerEvent, useMemo, useSyncExternalStore } from 'react';

import { NewComment, Thread } from '../comments/CommentCard.tsx';
import { CONTROLS, openCommentsPane } from '../comments/CommentsPane.tsx';
import { threadsOf } from '../comments/threads.ts';
import { type Editor, useEditor } from '../editor.tsx';
import { Icon } from '../ribbon/Icon.tsx';
import { elementsSaid, threadOn } from './elementSaid.ts';
import { chooseElement, setPageView, usePageView } from './pageView.ts';

/**
 * An element a comment was asked for: its open thread, to reply to, or a new one. `n` counts
 * requests: asking again gives the reply box the keyboard again.
 */
type Request = { sheet: string; element: string; n: number };

let request: Request | undefined;
let requests = 0;
const listeners = new Set<() => void>();

function set(next: Request | undefined) {
  request = next;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Opens the Comments pane on an element of the page `sheet`: its open thread, or a new one. */
export function commentOnElement(sheet: string, element: string) {
  set({ sheet, element, n: ++requests });
  // The pane is beside the page, not over it at full screen.
  setPageView({ full: false });
  openCommentsPane();
}

function closeRequest() {
  if (request !== undefined) set(undefined);
}

/** The page's HTML, or none when the tab is not a page (any more). */
function htmlOf(editor: Editor, sheet: string): string {
  try {
    return editor.workbook.page(sheet).html;
  } catch {
    return '';
  }
}

/** The open threads, by their elements' places in the page; those taken out last. */
function inOrder(threads: CommentThread[], elements: Map<string, string>): CommentThread[] {
  const places = new Map([...elements.keys()].map((id, at) => [id, at]));
  const place = (t: CommentThread) =>
    (t.element === undefined ? undefined : places.get(t.element)) ?? places.size;
  return threads.filter((t) => !t.resolved).toSorted((a, b) => place(a) - place(b));
}

export type CommentMark = { id: string; label: string };

/** `version` is only for memoizing: the same workbook holds other threads after a change. */
function marksOf(workbook: Workbook, sheet: string, html: string, _version: number): string {
  let threads: CommentThread[];
  try {
    threads = workbook.comments(sheet);
  } catch {
    threads = [];
  }
  const elements = elementsSaid(html);
  const marks = new Map<string, string>();
  for (const thread of threads) {
    const said = thread.element === undefined ? undefined : elements.get(thread.element);
    if (thread.resolved || thread.element === undefined || said === undefined) continue;
    marks.set(thread.element, `Comment on ${said}`);
  }
  return JSON.stringify([...marks].map(([id, label]) => ({ id, label })));
}

/** What the page marks: each element of it with an open thread, and the mark's name. */
export function useCommentMarks(sheet: string, html: string): CommentMark[] {
  const { workbook, version } = useEditor();
  const key = useMemo(
    () => marksOf(workbook, sheet, html, version),
    [workbook, sheet, html, version],
  );
  // The same marks are the same array, so that the page is sent them only when they change.
  return useMemo(() => JSON.parse(key) as CommentMark[], [key]);
}

/** The Comments pane on a page. */
export function PageComments() {
  const editor = useEditor();
  const { edit, selected } = usePageView();
  const asked = useSyncExternalStore(subscribe, () => request);
  const elements = elementsSaid(htmlOf(editor, editor.sheet));
  const threads = inOrder(threadsOf(editor), elements);
  const wanted = asked?.sheet === editor.sheet ? asked : undefined;
  const replyTo = wanted && threads.find((t) => t.element === wanted.element);
  const writing = wanted !== undefined && replyTo === undefined ? wanted : undefined;
  const chosen = edit ? selected?.id : undefined;

  return (
    <div className="comments-pane">
      <button
        type="button"
        className="comments-pane-new"
        disabled={chosen === undefined}
        onClick={() => {
          if (chosen !== undefined) commentOnElement(editor.sheet, chosen);
        }}
      >
        <Icon icon="review:show-comments" />
        New
      </button>
      {writing === undefined ? null : (
        <div className="comments-pane-thread" aria-current="true">
          <p className="comments-pane-anchor">{threadOn(elements.get(writing.element))}</p>
          <NewComment
            key={`new:${writing.element}:${writing.n}`}
            editor={editor}
            at={{ row: 0, col: 0, element: writing.element }}
            onDone={closeRequest}
            onCancel={closeRequest}
          />
        </div>
      )}
      {threads.length === 0 ? (
        writing === undefined ? (
          <p className="comments-pane-empty">There are no comments on this page.</p>
        ) : null
      ) : (
        <ul className="comments-pane-list" aria-label="Comment threads">
          {threads.map((thread) => {
            const on = thread.element === undefined ? undefined : elements.get(thread.element);
            const current =
              thread === replyTo || (chosen !== undefined && thread.element === chosen);
            // In Edit mode, choosing a thread selects its element.
            const choose = (e: PointerEvent) => {
              if (e.target instanceof Element && e.target.closest(CONTROLS)) return;
              if (edit && on !== undefined && thread.element !== undefined) {
                chooseElement(thread.element);
              }
            };
            return (
              <li
                key={thread.id}
                className="comments-pane-thread"
                aria-current={current || undefined}
                onPointerDown={choose}
              >
                <p className="comments-pane-anchor">{threadOn(on)}</p>
                <Thread
                  editor={editor}
                  thread={thread}
                  focusReply={thread === replyTo ? wanted?.n : undefined}
                  onDone={closeRequest}
                  onCancel={closeRequest}
                />
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
