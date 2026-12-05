import { useState } from 'react';
import { commentTime } from '../../editor/comments/time.ts';
import type { DocRange } from '@usual-office/core';
import { useEditor } from '../../editor/editor.tsx';
import { Thread, NewComment, Byline } from '../../editor/comments/CommentCard.tsx';
import { CONTROLS } from '../../editor/comments/CommentsPane.tsx';
import { reviewAuthor } from './author.ts';
import { setDocView, useDocView } from '../docState.ts';
import { newComment, selectRange } from './actions.ts';
import type { DocThread } from './ranges.ts';
import { useReview } from './useReview.ts';
import { textOf } from '../model.ts';

export function DraftComment({ range }: { range: DocRange }) {
  const editor = useEditor();
  function done(id?: string) {
    setDocView({ draft: undefined, activeThread: id });
    editor.focusEditor();
  }
  return (
    <NewComment
      editor={editor}
      at={range}
      author={reviewAuthor()}
      onDone={done}
      onCancel={() => done()}
    />
  );
}

export function ThreadBody({ thread, active = true }: { thread: DocThread; active?: boolean }) {
  const editor = useEditor();
  const view = useDocView();
  const first = thread.messages[0];
  if (first && (thread.resolved || !active))
    return (
      <div className={thread.resolved ? 'doc-comment-resolved' : 'doc-comment-summary'}>
        <button
          className="doc-review-summary"
          onPointerDown={(e) => e.preventDefault()}
          type="button"
          aria-expanded={false}
          onClick={() => {
            selectRange(thread);
            setDocView({ activeThread: thread.id, activeRevision: undefined });
            editor.focusEditor();
          }}
        >
          <Byline author={first.author}>
            <time>{commentTime(first.at)}</time>
          </Byline>
          <span>{first.text}</span>
        </button>
        {thread.deleted && <p>The text this comment was on was deleted</p>}
        {thread.resolved && (
          <>
            <span>Resolved</span>{' '}
            <button
              type="button"
              disabled={view.mode === 'Viewing'}
              onClick={() => {
                editor.apply({ type: 'resolveThread', thread: thread.id, resolved: false });
                setDocView({ activeThread: thread.id });
              }}
            >
              Reopen
            </button>
          </>
        )}
      </div>
    );
  return (
    <>
      {thread.deleted && (
        <p className="comments-pane-anchor">The text this comment was on was deleted</p>
      )}
      <fieldset className="doc-thread" disabled={view.mode === 'Viewing'}>
        <Thread
          editor={editor}
          thread={thread}
          author={reviewAuthor()}
          focusReply={undefined}
          onDone={editor.focusEditor}
          onCancel={editor.focusEditor}
        />
      </fieldset>
    </>
  );
}

export function DocumentComments() {
  const { editor, index, threads, thread, viewing } = useReview();
  const [filter, setFilter] = useState('All');
  const visible = threads.filter(
    (t) => filter === 'All' || (filter === 'Resolved') === !!t.resolved,
  );
  return (
    <div className="comments-pane">
      <label>
        Filter{' '}
        <select
          aria-label="Filter comments"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        >
          {['All', 'Active', 'Resolved'].map((label) => (
            <option key={label}>{label}</option>
          ))}
        </select>
      </label>
      <span>
        {visible.length} {visible.length === 1 ? 'item' : 'items'}
      </span>
      <button
        type="button"
        disabled={viewing || !threads.some((t) => t.resolved)}
        onClick={() =>
          editor.apply(
            threads.filter((t) => t.resolved).map((t) => ({ type: 'deleteComment', id: t.id })),
          )
        }
      >
        Delete All Resolved
      </button>
      <button type="button" className="comments-pane-new" disabled={viewing} onClick={newComment}>
        New
      </button>
      {!visible.length ? (
        <p className="comments-pane-empty">
          {threads.length
            ? 'No comments match this filter.'
            : 'There are no comments in this document.'}
        </p>
      ) : (
        <ul className="comments-pane-list" aria-label="Comment threads">
          {visible.map((t) => (
            <li
              key={t.id}
              className="comments-pane-thread"
              aria-current={t.id === thread?.id || undefined}
              onPointerDown={(e) => {
                if (e.target instanceof Element && e.target.closest(CONTROLS)) return;
                e.preventDefault();
                selectRange(t);
                setDocView({ activeThread: t.id });
                editor.focusEditor();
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
              <ThreadBody thread={t} active={thread?.id === t.id} />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
