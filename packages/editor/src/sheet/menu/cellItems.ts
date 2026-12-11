import { may, protectedSheet, selectionEditable } from '../protection/policy.ts';
import type { FilterCriteria } from '@usual-office/core/sheets';

import type { Editor } from '../editor.tsx';
import { columnValues } from '../filter/filterValues.ts';
import { openMessage } from '../ribbon/data/message.tsx';
import { newFilterRange, sheetFilter } from '../filter/sheetFilter.ts';
import { visibleBands } from '../filter/visibleRows.ts';
import { openFormatCells } from '../ribbon/home/formatCells.ts';
import { shortcutText } from '../../editor/ribbon/menu.tsx';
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

export function formatItem(editor: Editor): MenuEntry {
  return {
    label: 'Format Cells',
    icon: 'format-cells-pane',
    shortcut: shortcutText('mod+1'),
    run: () => openFormatCells(editor),
  };
}

export function filterItem(editor: Editor): MenuEntry {
  const { row, col } = editor.selection.active;
  const { sheet, workbook, view } = editor;
  const { filter } = sheetFilter(editor);
  const inFilter =
    filter &&
    row >= filter.range.startRow &&
    row <= filter.range.endRow &&
    col >= filter.range.startCol &&
    col <= filter.range.endCol;
  const source = inFilter ? filter.range : newFilterRange(editor);
  const range = source ?? editor.selection.last;
  const inside =
    (!protectedSheet(editor) || (inFilter && may(editor, 'useAutoFilter'))) &&
    row >= range.startRow &&
    row <= range.endRow &&
    col >= range.startCol &&
    col <= range.endCol;
  const cell = view.data
    ? view.data.get(row, col)
    : view.cells.find((candidate) => candidate.row === row && candidate.col === col);
  const text = cell?.display ?? '';
  const format = view.formats.at(row, col);
  const by = (criteria: FilterCriteria) => {
    if (!source) {
      openMessage(editor, 'Filter', 'Select a cell in the range you want to filter.');
      return;
    }
    editor.apply([
      ...(!inFilter ? [{ type: 'setFilter' as const, sheet, range }] : []),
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
                    inFilter ? filter : { range, criteria: [] },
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
