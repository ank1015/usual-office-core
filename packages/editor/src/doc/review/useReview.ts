import { rangeAfter, selectionAfterReview } from './anchors.ts';
import type { CommentThread, Op } from '@usual-office/core/docs';
import { useMemo } from 'react';
import { type EditorCommands, useEditor, useEditorCommands } from '../../editor/editor.tsx';
import { threadsOf } from '../../editor/comments/threads.ts';
import {
  type DocView,
  NO_DOC,
  sameValues,
  useDocView,
  useDocState,
  type DocState,
} from '../docState.ts';
import { allParagraphs } from '../parts/indexes.ts';
import { revisions, docThreads, selectedRange } from './ranges.ts';
import { textLocked } from './actions.ts';

type ReviewView = Pick<
  DocView,
  | 'body'
  | 'hiddenMarkup'
  | 'activeRevision'
  | 'activeThread'
  | 'selection'
  | 'mode'
  | 'draft'
  | 'finder'
>;

export function useReview() {
  const docState = useDocState();
  const editor = useEditor();
  const view = useDocView<ReviewView>(
    (v) => ({
      body: v.body,
      hiddenMarkup: v.hiddenMarkup,
      activeRevision: v.activeRevision,
      activeThread: v.activeThread,
      selection: v.selection,
      mode: v.mode,
      draft: v.draft,
      finder: v.finder,
    }),
    sameValues,
  );
  const all = threadsOf(editor);
  return useMemo(() => reviewOf(docState, editor, view, all), [docState, editor, view, all]);
}

/** Ribbon buttons subscribe to their displayed state and resolve the ranges when invoked. */
export function useRibbonReview() {
  const docState = useDocState();
  const editor = useEditorCommands();
  return (view = docState.view()) =>
    reviewOf(docState, editor, view, editor.model.editorView().comments);
}

/** The changes and threads of a body, read once for every group that shows them. */
// Shared by every editor on the page: kept by body, which is content.
const scanned = new WeakMap<
  object,
  {
    all: CommentThread[];
    index: ReturnType<typeof allParagraphs>;
    changes: ReturnType<typeof revisions>;
    threads: ReturnType<typeof docThreads>;
  }
>();
function scan(body: DocView['body'], all: CommentThread[]) {
  const key = body ?? NO_DOC;
  const known = scanned.get(key);
  if (known?.all === all) return known;
  const index = allParagraphs(key);
  const result = { all, index, changes: revisions(index), threads: docThreads(all, index) };
  scanned.set(key, result);
  return result;
}

function reviewOf(
  docState: DocState,
  editor: EditorCommands,
  view: ReviewView,
  all: CommentThread[],
) {
  const { index, changes, threads } = scan(view.body, all);
  const shown = changes.flatMap((change) => {
    const pieces = change.pieces.filter(
      (piece) =>
        !view.hiddenMarkup.includes(
          piece.kind === 'Formatted' ? 'Formatting' : 'Insertions and Deletions',
        ),
    );
    const first = pieces[0],
      last = pieces.at(-1);
    return first && last ? [{ ...change, from: first.from, to: last.to, pieces }] : [];
  });
  const current =
    shown.find((c) => c.id === view.activeRevision) ??
    shown.find((c) => selectedRange(index, c.pieces, view.selection));
  const thread =
    threads.find((t) => t.id === view.activeThread) ??
    selectedRange(index, threads, view.selection);
  // Deciding a suggestion changes the text: not while it is read-only.
  const viewing = textLocked(view.mode);
  function decide(accept: boolean, ids?: string[], nextId?: string, shownOnly = false) {
    if (viewing) return;
    const op: Op = {
      type: accept ? 'acceptSuggestions' : 'rejectSuggestions',
      ...(ids && { ids }),
      ...(shownOnly && view.hiddenMarkup.includes('Formatting') && { category: 'content' }),
      ...(shownOnly &&
        view.hiddenMarkup.includes('Insertions and Deletions') && { category: 'formatting' }),
    };
    const moved = view.selection && selectionAfterReview(editor.model, view.selection, [op]);
    const draft = view.draft && rangeAfter(editor.model, view.draft, [op]);
    const next = changes.find((c) => c.id === nextId);
    const target =
      next && selectionAfterReview(editor.model, { anchor: next.from, focus: next.to }, [op]);
    if (editor.apply(op)) {
      if (moved) view.finder?.select(moved);
      if (nextId) {
        if (target) view.finder?.select(target);
        docState.set({ activeRevision: nextId });
      }
      if (draft) docState.set({ draft });
    }
    editor.focusEditor();
  }
  return { editor, view, index, changes, shown, threads, current, thread, viewing, decide };
}
