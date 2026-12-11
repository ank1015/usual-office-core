// The toolbar's Functions (Σ) menu: SUM, AVERAGE, COUNT, MAX and MIN, then the functions by
// category. Choosing one starts editing the active cell with `=NAME(`; SUM and the others there
// propose the numbers just above the cell, or else just left of it, as Sheets does.

import type { CellRef, CellView } from '@usual-office/core/sheets';
import { useLayoutEffect, useRef, useState } from 'react';

import { type Editor, useEditor } from '../editor.tsx';
import type { MenuEntry } from '../menu/entries.ts';
import { Entries } from '../menu/GridMenu.tsx';
import { PopupTool } from '../toolbar/tools.tsx';
import { categories, functions } from './catalog.ts';
import type { Pointing } from './editStore.ts';
import { addressOf, type Area, isFormula } from './tokens.ts';

/** The menu's first items, which also propose a range. */
const COMMON = ['SUM', 'AVERAGE', 'COUNT', 'MAX', 'MIN'];

/** The run of numbers just above the cell, or else just left of it. */
export function proposedRange(cells: CellView[], at: CellRef): Area | undefined {
  const numbers = new Set(
    cells.filter((c) => c.value.type === 'number').map((c) => `${c.row}:${c.col}`),
  );
  const isNumber = (row: number, col: number) => numbers.has(`${row}:${col}`);
  let row = at.row - 1;
  while (row >= 0 && isNumber(row, at.col)) row--;
  if (row < at.row - 1)
    return { startRow: row + 1, endRow: at.row - 1, startCol: at.col, endCol: at.col };
  let col = at.col - 1;
  while (col >= 0 && isNumber(at.row, col)) col--;
  if (col < at.col - 1)
    return { startRow: at.row, endRow: at.row, startCol: col + 1, endCol: at.col - 1 };
  return undefined;
}

/** Starts editing the active cell with the function, or puts it in the formula being edited. */
export function insertFunction(editor: Editor, name: string, proposeRange = true) {
  const { edit } = editor;
  const s = edit.get();
  if (s !== undefined && isFormula(s.text)) {
    const start = s.pointing?.start ?? s.caret;
    const end = s.pointing?.end ?? s.caret;
    const call = `${name}(`;
    edit.update({
      text: s.text.slice(0, start) + call + s.text.slice(end),
      caret: start + call.length,
      pointing: undefined,
      placeCaret: true,
    });
    return;
  }
  const { active } = editor.selection;
  const initial =
    (editor.view.data
      ? editor.view.data.get(active.row, active.col)
      : editor.view.cells.find((c) => c.row === active.row && c.col === active.col)
    )?.input ?? '';
  let text = `=${name}(`;
  let caret = text.length;
  let pointing: Pointing | undefined;
  const range =
    proposeRange && COMMON.includes(name) ? proposedRange(editor.view.cells, active) : undefined;
  if (range !== undefined) {
    // The range proposed is pointed at: clicking or the arrow keys put another in its place.
    const ref = addressOf(range, 'cell');
    text = `=${name}(${ref})`;
    caret += ref.length;
    pointing = {
      start: caret - ref.length,
      end: caret,
      anchor: { row: range.startRow, col: range.startCol },
      focus: { row: range.endRow, col: range.endCol },
      kind: 'cell',
    };
  }
  edit.set({
    text,
    origin: { sheet: editor.sheet, row: active.row, col: active.col },
    initial,
    selection: editor.selection,
    caret,
    place: 'cell',
    pointing,
    placeCaret: true,
  });
}

function FunctionEntries({ close }: { close: () => void }) {
  const editor = useEditor();
  const section = useRef<HTMLDivElement>(null);
  // A fresh set of items each time the menu closes: no submenu is left open for the next time.
  const [opening, setOpening] = useState(0);

  useLayoutEffect(() => {
    const popup = section.current?.closest('[popover]');
    if (popup == null) return;
    const onToggle = (e: Event) => {
      if ((e as ToggleEvent).newState === 'closed') setOpening((n) => n + 1);
    };
    popup.addEventListener('toggle', onToggle);
    return () => popup.removeEventListener('toggle', onToggle);
  }, []);

  const all = functions();
  const run = (name: string) => () => insertFunction(editor, name);
  const item = (name: string): MenuEntry => ({ label: name, run: run(name) });
  const entries: MenuEntry[] = [
    ...COMMON.filter((name) => all.some((f) => f.name === name)).map(item),
    'divider',
    { label: 'All', submenu: all.map((f) => item(f.name)) },
    ...categories().map((category) => ({
      label: category,
      submenu: all.filter((f) => f.category === category).map((f) => item(f.name)),
    })),
  ];
  const closeAll = () => {
    for (const open of section.current?.querySelectorAll<HTMLElement>(':popover-open') ?? []) {
      open.hidePopover();
    }
    close();
  };
  return (
    <div ref={section} key={opening}>
      <Entries entries={entries} close={closeAll} />
    </div>
  );
}

export function FunctionsMenu() {
  return (
    <PopupTool label="Functions" icon="sigma">
      {({ close }) => <FunctionEntries close={close} />}
    </PopupTool>
  );
}
