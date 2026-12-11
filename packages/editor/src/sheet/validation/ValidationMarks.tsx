// What a validation rule draws by the active cell, in the pane that has it, as Excel does: the
// input message under it while it is selected, and, for a list with an in-cell dropdown, the
// ⌄ button just right of it that opens the list. The list itself is `ValidationListPopup`.

import type { CellRef, DataValidation, Range, Sheets } from '@usual-office/core/sheets';
import { memo, useLayoutEffect, useState } from 'react';

import { useEditor } from '../editor.tsx';
import { type GridPlacement, rangeBox } from '../GridMerges.tsx';
import { Icon } from '../../editor/ribbon/Icon.tsx';
import {
  closeValidationList,
  isDropdownRule,
  openValidationList,
  useValidationList,
} from './validationList.ts';
import './validation.css';

const BUTTON = 16;

// Shared by every editor on the page: kept by workbook and versions, read again for another.
let validationCache:
  | {
      workbook: Sheets;
      sheet: string;
      validationVersion: number;
      row: number;
      col: number;
      rule: DataValidation | null;
    }
  | undefined;

function cachedValidation(
  workbook: Sheets,
  sheet: string,
  validationVersion: number,
  at: CellRef,
): DataValidation | null {
  if (
    validationCache &&
    validationCache.workbook === workbook &&
    validationCache.sheet === sheet &&
    validationCache.validationVersion === validationVersion &&
    validationCache.row === at.row &&
    validationCache.col === at.col
  ) {
    return validationCache.rule;
  }
  const rule = workbook.dataValidation(sheet, at);
  validationCache = { workbook, sheet, validationVersion, row: at.row, col: at.col, rule };
  return rule;
}

export const ValidationMarks = memo(function ValidationMarks({
  active,
  own,
  ...placement
}: GridPlacement & { active: CellRef; own: Range }) {
  const editor = useEditor();
  const open = useValidationList();
  const { window, rows } = placement;
  const inside = (r: Range) =>
    active.row >= r.startRow &&
    active.row <= r.endRow &&
    active.col >= r.startCol &&
    active.col <= r.endCol;
  if (!inside(window) || !inside(own) || rows.size(active.row) === 0) return null;
  const sheetHasValidations =
    editor.sheets.find((s) => s.id === editor.sheet)?.hasValidations ?? true;
  if (!sheetHasValidations) return null;
  const rule = cachedValidation(editor.workbook, editor.sheet, editor.parts.validation, active);
  if (rule === null) return null;
  const box = rangeBox(placement, {
    startRow: active.row,
    endRow: active.row,
    startCol: active.col,
    endCol: active.col,
  });
  const message = rule.inputMessage;
  const dropdown = isDropdownRule(rule);
  const isOpen = open?.row === active.row && open.col === active.col;
  return (
    <>
      {dropdown ? (
        <button
          type="button"
          className="validation-arrow"
          aria-label="Show choices"
          aria-haspopup="listbox"
          aria-expanded={isOpen}
          style={{
            left: box.left + box.width + 1,
            top: box.top + Math.max(0, box.height - BUTTON),
            width: BUTTON,
            height: Math.min(BUTTON, box.height),
          }}
          onPointerDown={(e) => {
            e.stopPropagation();
            e.preventDefault();
          }}
          onClick={() =>
            isOpen ? closeValidationList(editor) : openValidationList(editor, active)
          }
        >
          <Icon icon="chevron-down" size={12} />
        </button>
      ) : null}
      {message !== undefined && (message.title || message.text) && !isOpen ? (
        <InputMessage
          key={`${active.row}:${active.col}`}
          title={message.title}
          text={message.text}
          left={box.left + Math.min(box.width, 40)}
          top={box.top + box.height + 6}
        />
      ) : null}
    </>
  );
});

function InputMessage({
  title,
  text,
  left,
  top,
}: {
  title: string | undefined;
  text: string | undefined;
  left: number;
  top: number;
}) {
  // Shown a moment after the cell is chosen, fading in, as Excel's.
  const [shown, setShown] = useState(false);
  useLayoutEffect(() => {
    const timer = setTimeout(() => setShown(true), 120);
    return () => clearTimeout(timer);
  }, []);
  return (
    <div
      className="validation-message"
      role="note"
      aria-label="Input message"
      data-shown={shown || undefined}
      style={{ left, top }}
    >
      {title ? <strong>{title}</strong> : null}
      {text ? <span>{text}</span> : null}
    </div>
  );
}
