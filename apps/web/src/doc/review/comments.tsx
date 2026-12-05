import type { DocRange } from '@usual-office/core';
import { useEditor } from '../../sheet/editor.tsx';
import { Thread, NewComment } from '../../sheet/comments/CommentCard.tsx';
import { CONTROLS } from '../../sheet/comments/CommentsPane.tsx';
import { reviewAuthor } from './author.ts';
import { usePresenceLink } from '../../sheet/presence/presence.tsx';
import { setDocView, useDocView } from '../docState.ts';
import { newComment, selectRange } from './actions.ts';
import type { DocThread } from './ranges.ts';
import { useReview } from './useReview.ts';
import { textOf } from '../model.ts';

export function DraftComment({ range }: { range: DocRange }) {
  const editor = useEditor();
  const link = usePresenceLink();
  function done(id?: string) {
    setDocView({ draft: undefined, activeThread: id });
    editor.focusGrid();
  }
  return (
    <NewComment
      editor={editor}
      at={range}
      author={reviewAuthor(link)}
      onDone={done}
      onCancel={() => done()}
    />
  );
}

export function ThreadBody({ thread }: { thread: DocThread }) {
  const editor = useEditor();
  const view = useDocView();
  const link = usePresenceLink();
  return (
    <>
      {thread.deleted && (
        <p className="comments-pane-anchor">The text this comment was on was deleted</p>
      )}
      <fieldset className="doc-thread" disabled={view.mode === 'Viewing'}>
        <Thread
          editor={editor}
          thread={thread}
          author={reviewAuthor(link)}
          focusReply={undefined}
          onDone={editor.focusGrid}
          onCancel={editor.focusGrid}
        />
      </fieldset>
    </>
  );
}

export function DocumentComments() {
  const { editor, index, threads, thread, viewing } = useReview();
  return (
    <div className="comments-pane">
      <button type="button" className="comments-pane-new" disabled={viewing} onClick={newComment}>
        New
      </button>
      {!threads.length ? (
        <p className="comments-pane-empty">There are no comments in this document.</p>
      ) : (
        <ul className="comments-pane-list" aria-label="Comment threads">
          {threads.map((t) => (
            <li
              key={t.id}
              className="comments-pane-thread"
              aria-current={t.id === thread?.id || undefined}
              onPointerDown={(e) => {
                if (e.target instanceof Element && e.target.closest(CONTROLS)) return;
                e.preventDefault();
                selectRange(t);
                setDocView({ activeThread: t.id });
                editor.focusGrid();
              }}
            >
              {!t.deleted && (
                <p className="comments-pane-anchor">
                  {index
                    .pieces({ anchor: t.from, focus: t.to })
                    .map((p) => textOf(p.paragraph).slice(p.from, p.to))
                    .join(' ')}
                </p>
              )}
              <ThreadBody thread={t} />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
