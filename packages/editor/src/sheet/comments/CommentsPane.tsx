// Excel's Comments pane (Review › Show Comments; spec/reference/excel/78): its title and
// ✕, a New button that writes a comment on the active cell, and the open sheet's threads by their
// cells' places, each a card as the comment card draws it; choosing one selects its cell. With
// none, "There are no comments in this file." On a page, its threads on its elements
// (`PageComments`, decision 0024).

import { type PointerEvent, useEffect, useRef, useState } from 'react';

import { useEditor } from '../editor.tsx';
import { Icon } from '../../editor/ribbon/Icon.tsx';
import { Thread } from './CommentCard.tsx';
import { COMMENTS_PANE } from './navigate.ts';
import { insertComment, threadsOf } from './threads.ts';
import '../../ui/comments.css';
import './comments.css';
import { openPane } from '../ribbon/hosts.tsx';
import type { InScope } from '../scope.ts';

export function openCommentsPane(scope: InScope, threadId?: string) {
  openPane(scope, {
    id: COMMENTS_PANE,
    title: 'Comments',
    render: () => <CommentsPane key={threadId} threadId={threadId} />,
  });
}

/** What inside a thread's card is its own control, which choosing the card leaves alone. */
export const CONTROLS = 'button, textarea, input, [role="menu"], [role="dialog"]';

/** The open tab's threads: a sheet's, or a page's. */
function CommentsPane({ threadId }: { threadId: string | undefined }) {
  const editor = useEditor();
  const [filter, setFilter] = useState('all');
  const all = threadsOf(editor);
  const threads = all.filter((t) => filter === 'all' || t.resolved === (filter === 'resolved'));
  const linked = useRef<HTMLLIElement>(null);
  useEffect(() => {
    linked.current?.scrollIntoView({ block: 'nearest' });
  }, []);
  const { active } = editor.selection;
  return (
    <div className="comments-pane">
      <div className="comments-pane-controls">
        <button
          type="button"
          className="comments-pane-new"
          onPointerDown={(e) => e.preventDefault()}
          onClick={() => insertComment(editor)}
        >
          <Icon icon="review:show-comments" />
          New
        </button>
        <select
          aria-label="Filter comments"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        >
          <option value="all">All comments</option>
          <option value="active">Active</option>
          <option value="resolved">Resolved</option>
        </select>
      </div>
      {threads.length === 0 ? (
        <p className="comments-pane-empty">
          {all.length === 0
            ? 'There are no comments in this file.'
            : 'No comments match this filter.'}
        </p>
      ) : (
        <ul className="comments-pane-list" aria-label="Comment threads">
          {threads.map((thread) => {
            const current = thread.row === active.row && thread.col === active.col;
            const choose = (e: PointerEvent) => {
              if (e.target instanceof Element && e.target.closest(CONTROLS)) return;
              // The keyboard stays with the cells.
              e.preventDefault();
              editor.goToCell.current?.({ row: thread.row, col: thread.col });
            };
            return (
              <li
                key={thread.id}
                ref={thread.id === threadId ? linked : undefined}
                className="comments-pane-thread"
                aria-current={current || undefined}
                onPointerDown={choose}
              >
                <Thread
                  editor={editor}
                  thread={thread}
                  focusReply={undefined}
                  showTimestamp={current}
                  onDone={editor.focusGrid}
                  onCancel={editor.focusGrid}
                />
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
