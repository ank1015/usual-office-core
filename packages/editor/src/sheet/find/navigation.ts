import type { Sheets } from '@usual-office/core/sheets';
import { useLayoutEffect } from 'react';

import type { Editor, EditorStore } from '../editor.tsx';
import { growToMerges, single, topLeft } from '../gridSelection.ts';
import type { Reference } from './reference.ts';
import { perEditor } from '../scope.ts';

type Destination = Reference & { focus: HTMLElement | undefined };
/** Where to go once the grid shows another sheet, by workbook: each editor's own. */
const pendingOf = perEditor(() => new WeakMap<Sheets, Destination>());

function show(editor: Editor, { range, focus }: Destination) {
  const merges = editor.view.merges;
  const start = { row: range.startRow, col: range.startCol };
  const active = topLeft(merges, start);
  editor.goToCell.current?.(active);
  editor.setSelection({ active, prior: [], last: growToMerges(range, merges) });
  focus?.focus({ preventScroll: true });
}

/** Select and reveal the reference, waiting for the grid when it is on another sheet. */
export function navigateTo(editor: Editor, reference: Reference, focus?: HTMLElement) {
  const destination = { ...reference, focus };
  if (reference.sheet === editor.sheet) {
    show(editor, destination);
    return;
  }
  pendingOf(editor).set(editor.workbook, destination);
  editor.openSheet(reference.sheet);
  const { startRow, startCol } = reference.range;
  editor.setSelection(single({ row: startRow, col: startCol }));
}

export function useFindNavigation(store: EditorStore | null, key: string) {
  useLayoutEffect(() => {
    if (!key) return;
    const editor = store?.get();
    if (!editor) return;
    const pending = pendingOf(editor);
    const target = pending.get(editor.workbook);
    if (target?.sheet !== editor.sheet) return;
    pending.delete(editor.workbook);
    show(editor, target);
  }, [store, key]);
}
