import { rangeAfter, selectionAfterReview } from './anchors.ts';
import type { Op } from '@usual-office/core';
import { useMemo } from 'react';
import { useEditor } from '../../editor/editor.tsx';
import { threadsOf } from '../../editor/comments/threads.ts';
import { NO_DOC, setDocView, useDocView } from '../docState.ts';
import { allParagraphs } from '../parts/indexes.ts';
import { revisions, docThreads, selectedRange } from './ranges.ts';

export function useReview() {
  const editor = useEditor();
  const view = useDocView();
  const body = view.body ?? NO_DOC;
  const index = useMemo(() => allParagraphs(body), [body]);
  const changes = useMemo(() => revisions(index), [index]);
  const all = threadsOf(editor);
  const threads = useMemo(() => docThreads(all, index), [all, index]);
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
  const viewing = view.mode === 'Viewing';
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
        setDocView({ activeRevision: nextId });
      }
      if (draft) setDocView({ draft });
    }
    editor.focusEditor();
  }
  return { editor, view, index, changes, shown, threads, current, thread, viewing, decide };
}
