import { Select } from '../../editor/ribbon/Select.tsx';
import { openCommentsPane } from '../../editor/comments/CommentsPane.tsx';
import { Button, Group, MenuButton, SplitButton } from '../../editor/ribbon/controls.tsx';
import { closePane, usePaneId } from '../../editor/ribbon/hosts.tsx';
import { Icon } from '../../editor/ribbon/Icon.tsx';
import { sameValues, useDocView, useDocState } from '../docState.ts';
import { markups, markupFilters, modes, newComment, selectRange, textLocked } from './actions.ts';
import { adjacent } from './ranges.ts';
import { useRibbonReview } from './useReview.ts';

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
  Commenting: 'review:new-comment',
  Viewing: 'review:viewing',
} as const;
const MODE_NOTE = {
  Editing: 'Edit document directly',
  Reviewing: 'Suggest changes',
  Commenting: 'Add comments only',
  Viewing: 'Read or print final document',
} as const;

export function ModeMenu({ tracking = false }: { tracking?: boolean }) {
  const docState = useDocState();
  const mode = useDocView((v) => v.mode);
  return (
    <MenuButton
      label={tracking ? 'Track Changes' : mode}
      text={tracking ? 'Track Changes' : mode}
      icon={tracking ? 'review:edit-note' : MODE_ICON[mode]}
      menu={() =>
        modes
          .filter((choice) => docState.allowed.includes(choice))
          .filter((choice) => !tracking || choice === 'Editing' || choice === 'Reviewing')
          .map((choice) => ({
            label: tracking ? (choice === 'Reviewing' ? 'Just Mine' : 'Off') : choice,
            icon: MODE_ICON[choice],
            preview: tracking ? undefined : MODE_NOTE[choice],
            checked: choice === mode || (tracking && choice === 'Editing' && mode === 'Viewing'),
            run: () => docState.set({ mode: choice, draft: undefined, pending: undefined }),
          }))
      }
    />
  );
}
function NewCommentButton() {
  const mode = useDocView((v) => v.mode);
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

export function InsertCommentGroup() {
  return (
    <Group name="Comments">
      <NewCommentButton />
    </Group>
  );
}

export function CommentGroup() {
  const docState = useDocState();
  const review = useRibbonReview();
  const { hasThreads, hasThread, hasResolved, viewing } = useDocView((v) => {
    const { threads, thread } = review(v);
    return {
      hasThreads: !!threads.length,
      hasThread: !!thread,
      hasResolved: threads.some((t) => t.resolved),
      viewing: v.mode === 'Viewing',
    };
  }, sameValues);
  const pane = usePaneId();
  function removeCurrent() {
    const { thread, editor } = review();
    if (thread) editor.apply({ type: 'deleteComment', id: thread.id });
  }
  function step(by: 1 | -1) {
    const { editor, index, threads, view, thread } = review();
    const t = adjacent(index, threads, view.selection, by, thread);
    if (t) {
      selectRange(t);
      docState.set({ activeThread: t.id, draft: undefined });
      editor.focusEditor();
    }
  }
  return (
    <Group name="Comments">
      <NewCommentButton />

      <Button
        label="Previous"
        icon="review:previous-comment"
        disabled={!hasThreads}
        onClick={() => step(-1)}
      />
      <Button
        label="Next"
        icon="review:next-comment"
        disabled={!hasThreads}
        onClick={() => step(1)}
      />
      <SplitButton
        label="Delete"
        arrowDisabled={viewing || !hasThreads}
        menu={() => [
          {
            label: 'Delete',
            icon: 'review:delete-comment',
            disabled: !hasThread,
            run: removeCurrent,
          },
          ...[false, true].map((resolved) => ({
            label: resolved ? 'Delete All Resolved' : 'Delete All Comments',
            icon: 'review:delete-all-comments',
            disabled: resolved ? !hasResolved : !hasThreads,
            run: () => {
              const { editor, threads } = review();
              editor.apply(
                threads
                  .filter((t) => !resolved || t.resolved)
                  .map((t) => ({ type: 'deleteComment', id: t.id })),
              );
            },
          })),
        ]}
        icon="review:delete-comment"
        disabled={!hasThread || viewing}
        onClick={removeCurrent}
      />
      <Button
        label="Show Comments"
        icon="review:show-comments"
        pressed={pane === 'comments'}
        onClick={() => (pane === 'comments' ? closePane() : openCommentsPane())}
      />
    </Group>
  );
}

export function TrackingGroup() {
  const docState = useDocState();
  const review = useRibbonReview();
  const { markup, hiddenMarkup, hasCurrent, hasChanges, hasShown, viewing } = useDocView((v) => {
    const { current, changes, shown } = review(v);
    return {
      markup: v.markup,
      hiddenMarkup: v.hiddenMarkup,
      hasCurrent: !!current,
      hasChanges: !!changes.length,
      hasShown: !!shown.length,
      viewing: textLocked(v.mode),
    };
  }, sameValues);
  function step(by: 1 | -1) {
    const { editor, index, shown, view, current } = review();
    const next = adjacent(index, shown, view.selection, by, current);
    if (next) {
      selectRange(next);
      docState.set({ activeRevision: next.id, markup: 'All Markup' });
      editor.focusEditor();
    }
  }
  return (
    <>
      <Group name="Markup">
        <Select
          label="Markup view"
          value={markup}
          options={markups}
          onChange={(next) => {
            docState.set({ markup: next });
            review().editor.focusEditor();
          }}
        />
        <MenuButton
          label="Show Markup"
          icon="review:show-comments"
          menu={() =>
            markupFilters.map((label) => ({
              label,
              checked: !hiddenMarkup.includes(label),
              run: () =>
                docState.set({
                  hiddenMarkup: hiddenMarkup.includes(label)
                    ? hiddenMarkup.filter((f) => f !== label)
                    : [...hiddenMarkup, label],
                }),
            }))
          }
        />
      </Group>
      <Group name="Tracking">
        <ModeMenu tracking />

        {(['Accept', 'Reject'] as const).map((label) => {
          const accept = label === 'Accept';
          const one = () => {
            const { current, decide } = review();
            if (current) decide(accept, [current.id]);
          };
          return (
            <SplitButton
              key={label}
              label={label}
              icon={accept ? 'review:accept-change' : 'review:delete-note'}
              text
              disabled={!hasCurrent || viewing}
              arrowDisabled={!hasChanges || viewing}
              onClick={one}
              menu={() => [
                {
                  label: label + ' and Move to Next',
                  icon: accept ? 'review:accept-change' : 'review:delete-note',
                  disabled: !hasCurrent,
                  run: () => {
                    const { current, decide, shown, index, view } = review();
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
                  disabled: !hasShown || markup === 'Original' || markup === 'No Markup',
                  run: () => {
                    const { decide, shown } = review();
                    decide(
                      accept,
                      shown.map((c) => c.id),
                      undefined,
                      true,
                    );
                  },
                },
                {
                  label: label + ' All Changes and Stop Tracking',
                  icon: accept ? 'review:accept-all' : 'review:reject-all',
                  run: () => {
                    review().decide(accept);
                    docState.set({ mode: 'Editing' });
                  },
                },
                {
                  label: label + ' This Change',
                  icon: accept ? 'review:accept-change' : 'review:delete-note',
                  disabled: !hasCurrent || viewing,
                  run: one,
                },
                {
                  label: label + ' All Changes',
                  icon: accept ? 'review:accept-all' : 'review:reject-all',
                  disabled: !hasChanges || viewing,
                  run: () => review().decide(accept),
                },
              ]}
            />
          );
        })}
        <Button
          label="Previous"
          icon="review:previous-note"
          disabled={!hasShown}
          onClick={() => step(-1)}
        />
        <Button label="Next" icon="review:next-note" disabled={!hasShown} onClick={() => step(1)} />
      </Group>
    </>
  );
}
