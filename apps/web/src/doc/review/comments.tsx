import { Select } from '../../editor/ribbon/Select.tsx';
import { memo, useState } from 'react';
import { commentTime } from '../../editor/comments/time.ts';
import type { DocRange } from '@usual-office/core';
import { useEditor } from '../../editor/editor.tsx';
import { useEditorFocus } from '../../editor/editorFocus.ts';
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

type ThreadProps = { thread: DocThread; active?: boolean };
function Reopen({ id }: { id: string }) {
  const editor = useEditor();
  const viewing = useDocView((v) => v.mode === 'Viewing');
  return (
    <button
      type="button"
      disabled={viewing}
      onClick={() => {
        editor.apply({ type: 'resolveThread', thread: id, resolved: false });
        setDocView({ activeThread: id });
      }}
    >
      Reopen
    </button>
  );
}
function ThreadSummary({ thread }: { thread: DocThread }) {
  const focusEditor = useEditorFocus();
  const first = thread.messages[0];
  if (!first) return null;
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
          focusEditor();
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
          <span>Resolved</span> <Reopen id={thread.id} />
        </>
      )}
    </div>
  );
}

export const ThreadBody = memo(
  function ThreadBody({ thread, active = true }: ThreadProps) {
    if (thread.messages.length && (thread.resolved || !active))
      return <ThreadSummary thread={thread} />;
    return <ActiveThread thread={thread} />;
  },
  (a, b) =>
    a.active === b.active &&
    (a.thread === b.thread || JSON.stringify(a.thread) === JSON.stringify(b.thread)),
);

function ActiveThread({ thread }: { thread: DocThread }) {
  const editor = useEditor();
  const mode = useDocView((v) => v.mode);
  return (
    <>
      {thread.deleted && (
        <p className="comments-pane-anchor">The text this comment was on was deleted</p>
      )}
      <fieldset className="doc-thread" disabled={mode === 'Viewing'}>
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
  const { index, threads, thread, viewing } = useReview();
  const rows = threads.map((item) => ({
    ...item,
    excerpt: item.deleted
      ? undefined
      : index
          .pieces({ anchor: item.from, focus: item.to })
          .map((p) => textOf(p.paragraph).slice(p.from, p.to))
          .join(' '),
  }));
  return <CommentsPaneBody threads={rows} active={thread?.id} viewing={viewing} />;
}

function DeleteResolved({ threads, viewing }: { threads: DocThread[]; viewing: boolean }) {
  const editor = useEditor();
  return (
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
  );
}

const CommentsPaneBody = memo(
  function CommentsPaneBody({
    threads,
    active,
    viewing,
  }: {
    threads: (DocThread & { excerpt: string | undefined })[];
    active: string | undefined;
    viewing: boolean;
  }) {
    const focusEditor = useEditorFocus();
    const [filter, setFilter] = useState('All');
    const visible = threads.filter(
      (t) => filter === 'All' || (filter === 'Resolved') === !!t.resolved,
    );
    return (
      <div className="comments-pane">
        <label>
          Filter{' '}
          <Select
            label="Filter comments"
            value={filter}
            options={['All', 'Active', 'Resolved']}
            onChange={setFilter}
          />
        </label>
        <span>
          {visible.length} {visible.length === 1 ? 'item' : 'items'}
        </span>
        <DeleteResolved threads={threads} viewing={viewing} />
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
                aria-current={t.id === active || undefined}
                onPointerDown={(e) => {
                  if (e.target instanceof Element && e.target.closest(CONTROLS)) return;
                  e.preventDefault();
                  selectRange(t);
                  setDocView({ activeThread: t.id });
                  focusEditor();
                }}
              >
                {!t.deleted && <p className="comments-pane-anchor">{t.excerpt}</p>}
                <ThreadBody thread={t} active={active === t.id} />
              </li>
            ))}
          </ul>
        )}
      </div>
    );
  },
  (a, b) =>
    a.active === b.active &&
    a.viewing === b.viewing &&
    JSON.stringify(a.threads) === JSON.stringify(b.threads),
);
