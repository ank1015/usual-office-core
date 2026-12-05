import { Select } from '../../editor/ribbon/Select.tsx';
import { openCommentsPane } from '../../editor/comments/CommentsPane.tsx';
import { Button, Group, MenuButton, SplitButton } from '../../editor/ribbon/controls.tsx';
import { closePane, usePaneId } from '../../editor/ribbon/hosts.tsx';
import { Icon } from '../../editor/ribbon/Icon.tsx';
import { setDocView, useDocView } from '../docState.ts';
import { markups, markupFilters, modes, newComment, selectRange } from './actions.ts';
import { adjacent } from './ranges.ts';
import { useReview } from './useReview.ts';

/** Opens and closes the Comments pane, beside the mode menu as in Word. */
export function CommentsButton() {
  const open = usePaneId() === 'comments';
  return (
    <button
      type="button"
      className="x-btn doc-comments-button"
      aria-label="Comments"
      aria-pressed={open}
      onClick={() => (open ? closePane() : openCommentsPane())}
    >
      <Icon icon="review:show-comments" size={16} />
      <span>Comments</span>
    </button>
  );
}

/** Each mode's icon and what it does, as Word's mode menu shows them. */
const MODE_ICON = {
  Editing: 'review:editing',
  Reviewing: 'review:edit-note',
  Viewing: 'review:viewing',
} as const;
const MODE_NOTE = {
  Editing: 'Edit document directly',
  Reviewing: 'Suggest changes',
  Viewing: 'Read or print final document',
} as const;

export function ModeMenu({ tracking = false }: { tracking?: boolean }) {
  const { mode } = useDocView();
  return (
    <MenuButton
      label={tracking ? 'Track Changes' : mode}
      text={tracking ? 'Track Changes' : mode}
      icon={tracking ? 'review:edit-note' : MODE_ICON[mode]}
      menu={() =>
        modes
          .filter((choice) => !tracking || choice !== 'Viewing')
          .map((choice) => ({
            label: tracking ? (choice === 'Reviewing' ? 'Just Mine' : 'Off') : choice,
            icon: MODE_ICON[choice],
            preview: tracking ? undefined : MODE_NOTE[choice],
            checked: choice === mode || (tracking && choice === 'Editing' && mode === 'Viewing'),
            run: () => setDocView({ mode: choice, draft: undefined, pending: undefined }),
          }))
      }
    />
  );
}
function NewCommentButton() {
  const { mode } = useDocView();
  return (
    <Button
      label="New Comment"
      text
      icon="review:new-comment"
      disabled={mode === 'Viewing'}
      onClick={newComment}
    />
  );
}

export function CommentGroup({ insert = false }: { insert?: boolean }) {
  const { editor, threads, thread, index, view, viewing } = useReview();
  const pane = usePaneId();
  function step(by: 1 | -1) {
    const t = adjacent(index, threads, view.selection, by, thread);
    if (t) {
      selectRange(t);
      setDocView({ activeThread: t.id, draft: undefined });
      editor.focusEditor();
    }
  }
  return (
    <Group name="Comments">
      <NewCommentButton />
      {!insert && (
        <>
          <Button
            label="Previous"
            icon="review:previous-comment"
            disabled={!threads.length}
            onClick={() => step(-1)}
          />
          <Button
            label="Next"
            icon="review:next-comment"
            disabled={!threads.length}
            onClick={() => step(1)}
          />
          <SplitButton
            label="Delete"
            arrowDisabled={viewing || !threads.length}
            menu={() => [
              {
                label: 'Delete',
                icon: 'review:delete-comment',
                disabled: !thread,
                run: () => thread && editor.apply({ type: 'deleteComment', id: thread.id }),
              },
              ...[false, true].map((resolved) => ({
                label: resolved ? 'Delete All Resolved' : 'Delete All Comments',
                icon: 'review:delete-all-comments',
                disabled: !threads.some((t) => !resolved || t.resolved),
                run: () =>
                  editor.apply(
                    threads
                      .filter((t) => !resolved || t.resolved)
                      .map((t) => ({ type: 'deleteComment', id: t.id })),
                  ),
              })),
            ]}
            icon="review:delete-comment"
            disabled={!thread || viewing}
            onClick={() => thread && editor.apply({ type: 'deleteComment', id: thread.id })}
          />
          <Button
            label="Show Comments"
            icon="review:show-comments"
            pressed={pane === 'comments'}
            onClick={() => (pane === 'comments' ? closePane() : openCommentsPane())}
          />
        </>
      )}
    </Group>
  );
}

export function TrackingGroup() {
  const { editor, index, view, changes, shown, current, viewing, decide } = useReview();
  function step(by: 1 | -1) {
    const next = adjacent(index, shown, view.selection, by, current);
    if (next) {
      selectRange(next);
      setDocView({ activeRevision: next.id, markup: 'All Markup' });
      editor.focusEditor();
    }
  }
  return (
    <>
      <Group name="Markup">
        <Select
          label="Markup view"
          value={view.markup}
          options={markups}
          onChange={(markup) => {
            setDocView({ markup });
            editor.focusEditor();
          }}
        />
        <MenuButton
          label="Show Markup"
          icon="review:show-comments"
          menu={() =>
            markupFilters.map((label) => ({
              label,
              checked: !view.hiddenMarkup.includes(label),
              run: () =>
                setDocView({
                  hiddenMarkup: view.hiddenMarkup.includes(label)
                    ? view.hiddenMarkup.filter((f) => f !== label)
                    : [...view.hiddenMarkup, label],
                }),
            }))
          }
        />
      </Group>
      <Group name="Tracking">
        <ModeMenu tracking />

        {(['Accept', 'Reject'] as const).map((label) => {
          const accept = label === 'Accept';
          const one = () => current && decide(accept, [current.id]);
          return (
            <SplitButton
              key={label}
              label={label}
              icon={accept ? 'review:accept-change' : 'review:delete-note'}
              text
              disabled={!current || viewing}
              arrowDisabled={!changes.length || viewing}
              onClick={one}
              menu={() => [
                {
                  label: label + ' and Move to Next',
                  icon: accept ? 'review:accept-change' : 'review:delete-note',
                  disabled: !current,
                  run: () => {
                    if (current)
                      decide(
                        accept,
                        [current.id],
                        shown.length > 1
                          ? adjacent(index, shown, view.selection, 1, current)?.id
                          : undefined,
                      );
                  },
                },
                {
                  label: label + ' All Changes Shown',
                  icon: accept ? 'review:accept-all' : 'review:reject-all',
                  disabled:
                    !shown.length || view.markup === 'Original' || view.markup === 'No Markup',
                  run: () =>
                    decide(
                      accept,
                      shown.map((c) => c.id),
                      undefined,
                      true,
                    ),
                },
                {
                  label: label + ' All Changes and Stop Tracking',
                  icon: accept ? 'review:accept-all' : 'review:reject-all',
                  run: () => {
                    decide(accept);
                    setDocView({ mode: 'Editing' });
                  },
                },
                {
                  label: label + ' This Change',
                  icon: accept ? 'review:accept-change' : 'review:delete-note',
                  disabled: !current || viewing,
                  run: one,
                },
                {
                  label: label + ' All Changes',
                  icon: accept ? 'review:accept-all' : 'review:reject-all',
                  disabled: !changes.length || viewing,
                  run: () => decide(accept),
                },
              ]}
            />
          );
        })}
        <Button
          label="Previous"
          icon="review:previous-note"
          disabled={!shown.length}
          onClick={() => step(-1)}
        />
        <Button
          label="Next"
          icon="review:next-note"
          disabled={!shown.length}
          onClick={() => step(1)}
        />
      </Group>
    </>
  );
}
