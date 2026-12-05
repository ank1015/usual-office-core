// The commands the search box finds that are on none of our tabs: the File menu's, and those of
// Excel's tabs the editor leaves out (View: Freeze Panes, Gridlines, Zoom; Insert's Link, until
// that tab has it). Registered as the tabs' controls
// register theirs (`commands.ts`), but run where they are, with no tab shown.

import { useEffect, useLayoutEffect, useRef } from 'react';

import { type Editor, useEditor } from '../editor.tsx';
import { type Command, registerCommand } from './commands.ts';
import { useFileMenu } from './FileMenu.tsx';
import { openInsertLink } from './insert/InsertLink.tsx';
import type { MenuEntry } from './menu.tsx';

/** The engine freezes at most 100 rows and 100 columns. */
const MAX_FROZEN = 100;
const ZOOMS = [50, 75, 100, 125, 150, 200];

function freeze(editor: Editor, rows: number, columns: number) {
  editor.apply({
    type: 'freeze',
    sheet: editor.sheet,
    rows: Math.min(rows, MAX_FROZEN),
    columns: Math.min(columns, MAX_FROZEN),
  });
  editor.focusGrid();
}

/** Excel's View › Freeze Panes: what is above and left of the active cell, the top row, or the first column. */
export function freezeEntries(editor: Editor): MenuEntry[] {
  const { frozenRows, frozenColumns } = editor.view.layout;
  const { row, col } = editor.selection.active;
  const frozen = frozenRows > 0 || frozenColumns > 0;
  return [
    { type: 'heading', label: 'Freeze Panes' },
    frozen
      ? {
          label: 'Unfreeze Panes',
          icon: 'file:unfreeze',
          run: () => freeze(editor, 0, 0),
        }
      : {
          label: 'Freeze Panes',
          icon: 'file:freeze-panes',
          disabled: row === 0 && col === 0,
          run: () => freeze(editor, row, col),
        },
    { label: 'Freeze Top Row', icon: 'file:freeze-top-row', run: () => freeze(editor, 1, 0) },
    {
      label: 'Freeze First Column',
      icon: 'file:freeze-first-column',
      run: () => freeze(editor, 0, 1),
    },
  ];
}

function zoomEntries(editor: Editor): MenuEntry[] {
  const percent = Math.round(editor.zoom * 100);
  const to = (next: number) => () => {
    editor.setZoom(Math.min(400, Math.max(10, next)) / 100);
    editor.focusGrid();
  };
  return [
    { label: 'Zoom In', icon: 'file:zoom-in', disabled: percent >= 400, run: to(percent + 10) },
    { label: 'Zoom Out', icon: 'file:zoom-out', disabled: percent <= 10, run: to(percent - 10) },
    ...ZOOMS.map((z): MenuEntry => ({
      label: `${z}%`,
      icon: 'file:zoom',
      checked: percent === z,
      keywords: [`zoom ${z}%`, `zoom to ${z}%`],
      run: to(z),
    })),
  ];
}

/** Registers the commands while the editor is open. */
export function useOffRibbonCommands() {
  const editor = useEditor();
  const view = editor.view.layout.view ?? { zoom: 100, gridlines: true };
  const { gridlines } = view;
  const fileEntries = useFileMenu();
  const commands = (): Command[] => [
    {
      tab: 'File',
      group: 'File',
      label: 'File',
      entries: fileEntries,
      offRibbon: true,
      menuOnly: true,
    },
    {
      tab: 'View',
      group: 'Window',
      label: 'Freeze Panes',
      icon: 'file:freeze-panes',
      entries: () => freezeEntries(editor),
      offRibbon: true,
    },
    {
      tab: 'View',
      group: 'Show',
      label: 'Gridlines',
      icon: 'file:gridlines',
      keywords: [gridlines ? 'hide gridlines' : 'show gridlines'],
      run: () => {
        editor.apply({
          type: 'setWorksheetView',
          sheet: editor.sheet,
          view: { ...view, gridlines: !gridlines },
        });
        editor.focusGrid();
      },
      offRibbon: true,
    },
    {
      tab: 'View',
      group: 'Zoom',
      label: 'Zoom',
      icon: 'file:zoom',
      entries: () => zoomEntries(editor),
      offRibbon: true,
    },
    {
      tab: 'Insert',
      group: 'Links',
      label: 'Link',
      icon: 'file:link',
      shortcut: 'mod+k',
      run: () => openInsertLink(editor),
      offRibbon: true,
    },
  ];
  // Read when the search reads them: as of the last render.
  const latest = useRef(commands);
  useLayoutEffect(() => {
    latest.current = commands;
  });
  useEffect(() => registerCommand(() => latest.current()), []);
}
