// A validation list's in-cell dropdown, as Excel's: which cells have one, and whether its list
// is open (kept outside React, so that a key can open it as well as its button).

import type { CellRef } from '@usual-office/core/sheets';
import { useSyncExternalStore } from 'react';

import type { Editor } from '../editor.tsx';

/** Whether the cell's rule is a list with Excel's In-cell dropdown on. */
export function hasDropdown(editor: Pick<Editor, 'workbook' | 'sheet'>, at: CellRef): boolean {
  const rule = editor.workbook.dataValidation(editor.sheet, at);
  return rule?.criteria.type === 'list' && rule.inCellDropdown !== false;
}

let open: CellRef | undefined;
const listeners = new Set<() => void>();

function set(next: CellRef | undefined) {
  open = next;
  for (const listener of listeners) listener();
}

export function openValidationList(at: CellRef) {
  set(at);
}

export function closeValidationList() {
  if (open !== undefined) set(undefined);
}

export function useValidationList(): CellRef | undefined {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => open,
  );
}
