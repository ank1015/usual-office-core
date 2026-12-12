import { may } from '../protection/policy.ts';
import type { DataSortOrder } from '@usual-office/core/sheets';

import type { Editor } from '../editor.tsx';
import { effectiveCellFormat } from '../ribbon/CellDecorations.tsx';
import { currentRegion, guessHeaders } from '../ribbon/data/region.ts';
import { openCustomSort } from '../ribbon/data/sort.tsx';
import type { MenuEntry } from './entries.ts';

export function sortItems(editor: Editor): MenuEntry[] {
  const { active, last } = editor.selection;
  const range = currentRegion(editor);
  const hasRange =
    range.startRow < range.endRow &&
    may(editor, 'sort') &&
    editor.workbook.editableRange(editor.sheet, range);
  const explicit = last.startRow !== last.endRow || last.startCol !== last.endCol;
  const sort = (order: DataSortOrder) => () =>
    editor.apply({
      type: 'sortData',
      sheet: editor.sheet,
      range,
      options: {
        axis: 'rows',
        hasHeader: !explicit && guessHeaders(editor, range),
        keys: [{ index: active.col, order }],
      },
    });
  const cell = {
    startRow: active.row,
    endRow: active.row,
    startCol: active.col,
    endCol: active.col,
  };
  const condition = editor.workbook.conditionalFormats(editor.sheet, cell)[0];
  const format = effectiveCellFormat(editor.view.formats.at(active.row, active.col), condition);
  const value = (
    editor.view.data
      ? editor.view.data.get(active.row, active.col)
      : editor.view.cells.find((c) => c.row === active.row && c.col === active.col)
  )?.value;
  const numeric = value?.type === 'number';
  const command = (label: string, icon: string, order: DataSortOrder, supported = true) => ({
    label,
    icon,
    ...(hasRange && supported ? { run: sort(order) } : {}),
  });
  return [
    {
      label: 'Sort',
      icon: 'sort-filter',
      submenu: [
        command(numeric ? 'Smallest to Largest' : 'Sort A to Z', 'sort-ascending', {
          type: 'values',
          ascending: true,
        }),
        command(numeric ? 'Largest to Smallest' : 'Sort Z to A', 'sort-descending', {
          type: 'values',
          ascending: false,
        }),
        'divider',
        command('Cell Color On Top', 'fill-color', {
          type: 'cellColor',
          color: format?.fillColor,
          first: true,
        }),
        command('Font Color On Top', 'font-color', {
          type: 'fontColor',
          color: format?.textColor,
          first: true,
        }),
        command(
          'Formatting Icon On Top',
          'conditional-formatting',
          { type: 'icon', icon: condition?.icon, first: true },
          condition?.icon !== undefined,
        ),
        'divider',
        {
          label: 'Custom Sort',
          icon: 'custom-sort',
          ...(hasRange ? { run: () => openCustomSort(editor, range) } : {}),
        },
      ],
    },
  ];
}
