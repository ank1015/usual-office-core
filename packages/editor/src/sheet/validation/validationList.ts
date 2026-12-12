// A validation list's in-cell dropdown, as Excel's: which cells have one, and whether its list
// is open (kept outside React, so that a key can open it as well as its button; each editor's
// own, `scope.ts`).

import type { CellRef, DataValidation, SheetInfo } from '@usual-office/core/sheets';
import type { Editor } from '../editor.tsx';
import { type InScope, perEditorStore, useSheetScope, useStore } from '../scope.ts';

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

const openOf = perEditorStore<CellRef | undefined>(() => undefined);

export function openValidationList(scope: InScope, at: CellRef) {
  openOf(scope).set(at);
}

export function closeValidationList(scope: InScope) {
  openOf(scope).set(undefined);
}

export function useValidationList(): CellRef | undefined {
  return useStore(openOf(useSheetScope()));
}
