import { may, mayDeleteLines, selectionEditable } from '../protection/policy.ts';
// The menu of a column's or row's header, opened by right-clicking it, and its Resize dialog.
// It acts on the selected columns (or rows): the grid selects the one clicked first when it was
// not selected.

import type { Value } from '@usual-office/core/sheets';
import { type FormEvent, useLayoutEffect, useRef, useState } from 'react';

import { DEFAULT_FONT, DEFAULT_FONT_SIZE, fontStack } from '../cellStyle.ts';
import { useEditor } from '../editor.tsx';
import { DEFAULT_COLUMN_WIDTH, DEFAULT_ROW_HEIGHT } from '../gridGeometry.ts';
import { columnAt, rowAt } from '../sheetData.ts';
import { MenuDivider, MenuItem } from '../toolbar/tools.tsx';
import {
  type Axis,
  countName,
  deleteLines,
  insertLines,
  linesName,
  span,
} from './rowColumnItems.ts';
import { sortSheet } from './sortItems.ts';

const MIN_SIZE = 2;
const MAX_SIZE = 2000;
/** Room around a cell's text: its padding on both sides and its border. */
const TEXT_ROOM = 12;

function shown(value: Value): string {
  switch (value.type) {
    case 'number':
      return String(value.value);
    case 'text':
      return value.value;
    case 'bool':
      return value.value ? 'TRUE' : 'FALSE';
    case 'error':
      return value.value;
    case 'empty':
      return '';
  }
}

export function HeaderMenu({
  at,
  axis,
  onClose,
}: {
  at: { x: number; y: number };
  axis: Axis;
  onClose: () => void;
}) {
  const editor = useEditor();
  const menu = useRef<HTMLDivElement>(null);
  const [resizing, setResizing] = useState(false);

  useLayoutEffect(() => {
    const el = menu.current;
    if (el === null) return;
    el.showPopover();
    const { width, height } = el.getBoundingClientRect();
    el.style.left = `${Math.max(4, Math.min(at.x, innerWidth - width - 4))}px`;
    el.style.top = `${Math.max(4, Math.min(at.y, innerHeight - height - 4))}px`;
    el.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
  }, [at]);

  if (resizing) return <ResizeDialog axis={axis} onClose={onClose} />;

  const close = () => {
    menu.current?.hidePopover();
    onClose();
    editor.focusGrid();
  };
  const run = (action: () => void) => () => {
    close();
    action();
  };
  const [start, end] = span(editor, axis);
  const lines = linesName(editor, axis);
  const count = countName(editor, axis);
  const sheet = editor.sheet;
  const { rowCount, columnCount } = editor.view.layout;
  const clear = () =>
    editor.apply({
      type: 'clearCells',
      sheet,
      ranges: [
        axis === 'row'
          ? { startRow: start, endRow: end, startCol: 0, endCol: columnCount - 1 }
          : { startRow: 0, endRow: rowCount - 1, startCol: start, endCol: end },
      ],
    });
  const hide = () =>
    editor.apply({ type: axis === 'row' ? 'hideRows' : 'hideColumns', sheet, start, end });

  return (
    <div
      ref={menu}
      className="sheet-popup grid-menu"
      role="menu"
      aria-label={axis === 'row' ? 'Row actions' : 'Column actions'}
      popover="auto"
      style={{ left: at.x, top: at.y }}
      onToggle={(e) => {
        // React passes a nested popover's toggle up to this one's handler.
        if (e.target !== e.currentTarget) return;
        if (e.newState === 'closed') {
          onClose();
          editor.focusGrid();
        }
      }}
      onKeyDown={(e) => {
        const items = Array.from(
          e.currentTarget.querySelectorAll<HTMLElement>('[role="menuitem"]'),
        );
        const i = items.findIndex((item) => item === document.activeElement);
        if (e.key === 'Escape') {
          e.preventDefault();
          close();
        } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
          e.preventDefault();
          const next = (i + (e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length;
          items[next]?.focus();
        }
      }}
    >
      {axis === 'row' ? (
        <>
          <MenuItem
            disabled={!may(editor, 'insertRows')}
            onSelect={run(() => insertLines(editor, 'row', false))}
          >
            {`Insert ${count} above`}
          </MenuItem>
          <MenuItem
            disabled={!may(editor, 'insertRows')}
            onSelect={run(() => insertLines(editor, 'row', true))}
          >
            {`Insert ${count} below`}
          </MenuItem>
        </>
      ) : (
        <>
          <MenuItem
            disabled={!may(editor, 'insertColumns')}
            onSelect={run(() => insertLines(editor, 'col', false))}
          >
            {`Insert ${count} left`}
          </MenuItem>
          <MenuItem
            disabled={!may(editor, 'insertColumns')}
            onSelect={run(() => insertLines(editor, 'col', true))}
          >
            {`Insert ${count} right`}
          </MenuItem>
        </>
      )}
      <MenuDivider />
      <MenuItem
        disabled={!mayDeleteLines(editor, axis)}
        onSelect={run(() => deleteLines(editor, axis))}
      >{`Delete ${lines}`}</MenuItem>
      <MenuItem
        disabled={!selectionEditable(editor)}
        onSelect={run(clear)}
      >{`Clear ${lines}`}</MenuItem>
      <MenuItem
        disabled={!may(editor, axis === 'row' ? 'formatRows' : 'formatColumns')}
        onSelect={run(hide)}
      >{`Hide ${lines}`}</MenuItem>
      <MenuItem
        disabled={!may(editor, axis === 'row' ? 'formatRows' : 'formatColumns')}
        onSelect={() => setResizing(true)}
      >{`Resize ${lines}`}</MenuItem>
      {axis === 'col' ? (
        <>
          <MenuDivider />
          <MenuItem
            disabled={!may(editor, 'sort') || !selectionEditable(editor)}
            onSelect={run(() => sortSheet(editor, true))}
          >
            Sort sheet A → Z
          </MenuItem>
          <MenuItem
            disabled={!may(editor, 'sort') || !selectionEditable(editor)}
            onSelect={run(() => sortSheet(editor, false))}
          >
            Sort sheet Z → A
          </MenuItem>
        </>
      ) : null}
    </div>
  );
}

/** Asks for a width (or height) in pixels, or to fit the cells' contents, as Sheets does. */
function ResizeDialog({ axis, onClose }: { axis: Axis; onClose: () => void }) {
  const editor = useEditor();
  const dialog = useRef<HTMLDialogElement>(null);
  const [start, end] = span(editor, axis);
  const { layout, cells, formats } = editor.view;
  const fallback = axis === 'row' ? DEFAULT_ROW_HEIGHT : DEFAULT_COLUMN_WIDTH;
  const current = axis === 'row' ? rowAt(layout, start)?.height : columnAt(layout, start)?.width;
  const [mode, setMode] = useState<'pixels' | 'fit'>('pixels');
  const [pixels, setPixels] = useState(String(current ?? fallback));
  const size = Number(pixels);
  const valid = Number.isInteger(size) && size >= MIN_SIZE && size <= MAX_SIZE;
  const lines = linesName(editor, axis);
  const noun = axis === 'row' ? 'row height' : 'column width';

  useLayoutEffect(() => dialog.current?.showModal(), []);

  function close() {
    dialog.current?.close();
  }

  /** The size that shows every cell's contents in the lines: Sheets' Fit to data. */
  function fitted(): number {
    const inLines = cells.filter((c) => {
      const i = axis === 'row' ? c.row : c.col;
      return i >= start && i <= end;
    });
    if (axis === 'row') {
      let points = DEFAULT_FONT_SIZE;
      for (const c of inLines) {
        points = Math.max(points, formats.at(c.row, c.col)?.fontSize ?? 0);
      }
      // A line of text is 1.22 times its size, in pixels at 4/3 a point, with room above: 20
      // at 11pt, as Excel's rows.
      return Math.max(DEFAULT_ROW_HEIGHT, Math.ceil((points * 4 * 1.22) / 3 + 2));
    }
    const context = document.createElement('canvas').getContext('2d');
    if (context === null || inLines.length === 0) return DEFAULT_COLUMN_WIDTH;
    let widest = 0;
    for (const c of inLines) {
      const f = formats.at(c.row, c.col) ?? {};
      context.font = [
        f.italic === true ? 'italic' : '',
        f.bold === true ? '600' : '400',
        `${f.fontSize ?? DEFAULT_FONT_SIZE}pt`,
        fontStack(f.fontFamily ?? DEFAULT_FONT),
      ]
        .filter(Boolean)
        .join(' ');
      widest = Math.max(widest, context.measureText(shown(c.value)).width);
    }
    return Math.ceil(widest) + TEXT_ROOM;
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    if (mode === 'pixels' && !valid) return;
    const chosen = Math.min(MAX_SIZE, Math.max(MIN_SIZE, mode === 'fit' ? fitted() : size));
    const sheet = editor.sheet;
    editor.apply(
      axis === 'row'
        ? { type: 'setRowHeight', sheet, start, end, height: chosen }
        : { type: 'setColumnWidth', sheet, start, end, width: chosen },
    );
    close();
  }

  return (
    <dialog
      ref={dialog}
      className="sheet-dialog"
      aria-label={`Resize ${lines}`}
      onClose={() => {
        onClose();
        editor.focusGrid();
      }}
    >
      <form onSubmit={submit}>
        <h2>{`Resize ${lines}`}</h2>
        <label className="sheet-dialog-choice">
          <input
            type="radio"
            name="resize"
            checked={mode === 'pixels'}
            onChange={() => setMode('pixels')}
          />
          {`Enter new ${noun} in pixels. (Default: ${fallback})`}
        </label>
        <input
          className="sheet-dialog-number"
          aria-label={axis === 'row' ? 'Row height in pixels' : 'Column width in pixels'}
          inputMode="numeric"
          value={pixels}
          disabled={mode !== 'pixels'}
          onChange={(e) => setPixels(e.currentTarget.value.trim())}
        />
        <label className="sheet-dialog-choice">
          <input
            type="radio"
            name="resize"
            checked={mode === 'fit'}
            onChange={() => setMode('fit')}
          />
          Fit to data
        </label>
        <div className="sheet-dialog-buttons">
          <button type="button" onClick={close}>
            Cancel
          </button>
          <button type="submit" className="primary" disabled={mode === 'pixels' && !valid}>
            OK
          </button>
        </div>
      </form>
    </dialog>
  );
}
