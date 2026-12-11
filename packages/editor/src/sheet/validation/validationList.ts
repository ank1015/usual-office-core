// A validation list's in-cell dropdown, as Excel's: which cells have one, and whether its list
// is open (kept outside React, so that a key can open it as well as its button).

import type { CellRef, DataValidation, SheetInfo } from '@usual-office/core/sheets';
import { useSyncExternalStore } from 'react';

import type { Editor } from '../editor.tsx';

/** Whether a validation rule is a list with Excel's In-cell dropdown on. */
export function isDropdownRule(rule: DataValidation | null | undefined): boolean {
  return rule?.criteria.type === 'list' && rule.inCellDropdown !== false;
}

/** Whether the cell's rule is a list with Excel's In-cell dropdown on. */
export function hasDropdown(
  editor: Pick<Editor, 'workbook' | 'sheet'> & { sheets?: readonly SheetInfo[] },
  at: CellRef,
): boolean {
  const sheetInfo = editor.sheets?.find((s) => s.id === editor.sheet);
  if (sheetInfo && !sheetInfo.hasValidations) return false;
  const rule = editor.workbook.dataValidation(editor.sheet, at);
  return isDropdownRule(rule);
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
