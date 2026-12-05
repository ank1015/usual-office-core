import { may, protectedSheet, selectionEditable } from '../protection/policy.ts';
import type { FilterCriteria } from '@usual-office/core/sheets';

import type { Editor } from '../editor.tsx';
import { columnValues } from '../filter/filterValues.ts';
import { newFilterRange, sheetFilter } from '../filter/sheetFilter.ts';
import { visibleBands } from '../filter/visibleRows.ts';
import { openFormatCells } from '../ribbon/home/FormatCellsPane.tsx';
import { shortcutText } from '../ribbon/menu.tsx';
import type { MenuEntry } from './entries.ts';

export function clearContents(editor: Editor): MenuEntry {
  return {
    label: 'Clear Contents',
    disabled: !selectionEditable(editor),
    icon: 'clear-contents',
    shortcut: 'Delete',
    run: () => {
      const { filtered } = sheetFilter(editor);
      const ranges = editor.ranges.flatMap((range) => visibleBands(range, filtered));
      if (ranges.length) editor.apply({ type: 'clearCells', sheet: editor.sheet, ranges });
    },
  };
}

export function formatItem(): MenuEntry {
  return {
    label: 'Format Cells',
    icon: 'format-cells-pane',
    shortcut: shortcutText('mod+1'),
    run: () => openFormatCells(),
  };
}

export function filterItem(editor: Editor): MenuEntry {
  const { row, col } = editor.selection.active;
  const { sheet, workbook, view } = editor;
  const { filter } = sheetFilter(editor);
  const range = filter?.range ?? newFilterRange(editor) ?? editor.selection.last;
  const inside =
    (!protectedSheet(editor) || (filter !== null && may(editor, 'useAutoFilter'))) &&
    row > range.startRow &&
    row <= range.endRow &&
    col >= range.startCol &&
    col <= range.endCol;
  const cell = view.cells.find((candidate) => candidate.row === row && candidate.col === col);
  const text = cell?.display ?? '';
  const format = view.formats.at(row, col);
  const by = (criteria: FilterCriteria) => {
    editor.apply([
      ...(filter === null ? [{ type: 'setFilter' as const, sheet, range }] : []),
      { type: 'setFilterCriteria', sheet, column: col, criteria },
    ]);
  };
  return {
    label: 'Filter',
    icon: 'filter',
    submenu: [
      {
        label: `Cell Value "${text}"`,
        icon: 'filter',
        ...(inside
          ? {
              run: () =>
                by({
                  hiddenValues: columnValues(
                    workbook,
                    sheet,
                    filter ?? { range, criteria: [] },
                    col,
                    view.cells,
                    view.formats,
                  )
                    .filter((value) => value.text !== text)
                    .map((value) => value.text),
                }),
            }
          : {}),
      },
      {
        label: 'Cell Color',
        icon: 'fill-color',
        ...(inside
          ? { run: () => by({ color: { target: 'fill', color: format?.fillColor ?? '#ffffff' } }) }
          : {}),
      },
      {
        label: 'Font Color',
        icon: 'font-color',
        ...(inside
          ? { run: () => by({ color: { target: 'text', color: format?.textColor ?? '#000000' } }) }
          : {}),
      },
      { label: 'Cell Icon', icon: 'conditional-formatting' },
    ],
  };
}
