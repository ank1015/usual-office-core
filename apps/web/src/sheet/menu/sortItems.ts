import { may, selectionEditable } from '../protection/policy.ts';
// Sorting, from the grid's menu: Sort range ▸, by the active cell's column or with the advanced
// options; and from a column's header menu, sorting the sheet by that column.

import type { Editor } from '../editor.tsx';
import { columnName, openSortDialog } from '../filter/sheetFilter.ts';
import type { MenuEntry } from './entries.ts';

/** An entry's `run`, left out when it is not available (the entry is then disabled). */
function run(action: (() => void) | undefined) {
  return action === undefined ? {} : { run: action };
}

export function sortItems(editor: Editor): MenuEntry[] {
  const { last, active, prior } = editor.selection;
  // Sheets sorts one range of more than one row.
  const sortable =
    may(editor, 'sort') &&
    selectionEditable(editor) &&
    prior.length === 0 &&
    last.endRow > last.startRow;
  const by = (ascending: boolean) =>
    sortable
      ? () =>
          editor.apply({
            type: 'sortRange',
            sheet: editor.sheet,
            range: last,
            keys: [{ column: active.col, ascending }],
            hasHeader: false,
          })
      : undefined;
  const name = columnName(active.col);
  return [
    {
      label: 'Sort range',
      submenu: [
        { label: `Sort range by column ${name} (A to Z)`, ...run(by(true)) },
        { label: `Sort range by column ${name} (Z to A)`, ...run(by(false)) },
        'divider',
        {
          label: 'Advanced range sorting options',
          ...run(sortable ? () => openSortDialog(last) : undefined),
        },
      ],
    },
  ];
}

/** Sorts the rows below the frozen ones by the active cell's column: Sort sheet A → Z. */
export function sortSheet(editor: Editor, ascending: boolean) {
  const { rowCount, columnCount, frozenRows } = editor.view.layout;
  if (frozenRows >= rowCount - 1) return;
  editor.apply({
    type: 'sortRange',
    sheet: editor.sheet,
    range: { startRow: frozenRows, endRow: rowCount - 1, startCol: 0, endCol: columnCount - 1 },
    keys: [{ column: editor.selection.active.col, ascending }],
    hasHeader: false,
  });
}
