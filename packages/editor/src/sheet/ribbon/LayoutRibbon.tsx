// Page Layout, as Excel for the web's simplified ribbon has it (spec/reference/excel 12, 55,
// 66): Page Setup (the print view) · Print Area ⌄ · Breaks ⌄ | Sheet Right-to-Left.

import type { Op } from '@usual-office/core/sheets';

import { useEditor } from '../editor.tsx';
import { openPanel } from '../panels.ts';
import {
  Button,
  Group,
  type MenuEntry,
  MenuButton,
  RibbonTab,
} from '../../editor/ribbon/controls.tsx';

export function LayoutRibbon() {
  const editor = useEditor();
  const { sheet, ranges, selection, workbook } = editor;
  const layout = workbook.pageLayout(sheet);
  const { row, col } = selection.active;
  const hasArea = layout.printAreas.length > 0;

  const printArea = (): MenuEntry[] => [
    {
      label: 'Set Print Area',
      icon: 'layout:print-area',
      run: () => editor.apply({ type: 'setPrintAreas', sheet, areas: ranges }),
    },
    {
      label: 'Clear Print Area',
      disabled: !hasArea,
      run: () => editor.apply({ type: 'setPrintAreas', sheet, areas: [] }),
    },
    {
      label: 'Add to Print Area',
      disabled: !hasArea,
      run: () => editor.apply(ranges.map((area) => ({ type: 'addPrintArea', sheet, area }))),
    },
  ];

  // As Excel's: above and left of the active cell; only above in column A, only left in row 1.
  const breakOp = (enabled: boolean): Op => ({
    type: 'setPageBreak',
    sheet,
    enabled,
    ...(row === 0 ? {} : { row }),
    ...(col === 0 ? {} : { column: col }),
  });
  const breaks = (): MenuEntry[] => [
    {
      label: 'Insert Page Break',
      icon: 'layout:insert-break',
      disabled: row === 0 && col === 0,
      run: () => editor.apply(breakOp(true)),
    },
    {
      label: 'Remove Page Break',
      icon: 'layout:remove-break',
      disabled: !layout.rowBreaks.includes(row) && !layout.columnBreaks.includes(col),
      run: () => editor.apply(breakOp(false)),
    },
    {
      label: 'Reset All Page Breaks',
      icon: 'layout:reset-breaks',
      disabled: layout.rowBreaks.length + layout.columnBreaks.length === 0,
      run: () => editor.apply({ type: 'resetPageBreaks', sheet }),
    },
  ];

  return (
    <RibbonTab>
      <Group name="Page Setup">
        <Button
          label="Page Setup"
          icon="layout:page-setup"
          text
          keywords={['print', 'preview', 'paper', 'margins', 'orientation', 'scaling']}
          onClick={() => openPanel(editor, 'print')}
        />
        <MenuButton label="Print Area" icon="layout:print-area" text menu={printArea} />
        <MenuButton label="Breaks" icon="layout:breaks" text menu={breaks} />
      </Group>
      <Group name="Sheet Options">
        <Button
          label="Sheet Right-to-Left"
          icon="layout:sheet-rtl"
          text
          pressed={layout.rightToLeft}
          onClick={() =>
            editor.apply({ type: 'setSheetRightToLeft', sheet, enabled: !layout.rightToLeft })
          }
        />
      </Group>
    </RibbonTab>
  );
}
