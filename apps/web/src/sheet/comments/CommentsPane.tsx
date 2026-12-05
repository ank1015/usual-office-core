// Excel's Comments pane (Review › Comment › Show Comments; spec/reference/excel/78): its title and
// ✕, a New button that writes a comment on the active cell, and the open sheet's threads by their
// cells' places, each a card as the comment card draws it; choosing one selects its cell. With
// none, "There are no comments in this file." On a page, its threads on its elements
// (`PageComments`, decision 0024).

import type { PointerEvent } from 'react';

import { useEditor } from '../editor.tsx';
import { DocumentComments } from '../../doc/review/comments.tsx';
import { PageComments } from '../page/PageComments.tsx';
import { openPane } from '../ribbon/hosts.tsx';
import { Icon } from '../ribbon/Icon.tsx';
import { Thread } from './CommentCard.tsx';
import { COMMENTS_PANE, threadsInOrder } from './navigate.ts';
import { insertComment } from './threads.ts';
import './comments.css';

export function openCommentsPane() {
  openPane({ id: COMMENTS_PANE, title: 'Comments', render: () => <CommentsPane /> });
}

/** What inside a thread's card is its own control, which choosing the card leaves alone. */
export const CONTROLS = 'button, textarea, input, [role="menu"], [role="dialog"]';

/** The open tab's threads: a sheet's, or a page's. */
function CommentsPane() {
  const editor = useEditor();
  const kind = editor.sheets.find((s) => s.id === editor.sheet)?.kind;
  if (kind === 'doc') return <DocumentComments />;
  return kind === 'html' ? <PageComments /> : <SheetComments />;
}

function SheetComments() {
  const editor = useEditor();
  const threads = threadsInOrder(editor);
  const { active } = editor.selection;
  return (
    <div className="comments-pane">
      <button
        type="button"
        className="comments-pane-new"
        onPointerDown={(e) => e.preventDefault()}
        onClick={() => insertComment(editor)}
      >
        <Icon icon="review:show-comments" />
        New
      </button>
      {threads.length === 0 ? (
        <p className="comments-pane-empty">There are no comments in this file.</p>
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
                className="comments-pane-thread"
                aria-current={current || undefined}
                onPointerDown={choose}
              >
                <Thread
                  editor={editor}
                  thread={thread}
                  focusReply={undefined}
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
