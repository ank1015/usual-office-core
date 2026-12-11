import { may } from '../protection/policy.ts';
import { useState } from 'react';

import { useEditor } from '../editor.tsx';
import { fitOps, resizeOps } from '../gridFit.ts';
import { DEFAULT_COLUMN_WIDTH, DEFAULT_ROW_HEIGHT } from '../gridGeometry.ts';
import { RibbonField } from '../../editor/ribbon/controls.tsx';
import { columnAt, rowAt } from '../sheetData.ts';
import { clearContents, formatItem } from './cellItems.ts';
import { clipboardItems } from './clipboardItems.ts';
import type { MenuEntry } from './entries.ts';
import { ContextMenu } from './GridMenu.tsx';
import { changesItems } from './reviewItems.ts';
import {
  type Axis,
  contextLineName,
  deleteLineItem,
  insertLineItems,
  selectedLines,
  span,
} from './rowColumnItems.ts';
import { openDialog } from '../ribbon/hosts.tsx';
import { RibbonDialog } from '../ribbon/RibbonDialog.tsx';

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
  const { sheet, view } = editor;
  const row = axis === 'row';
  const disabled = !may(editor, row ? 'formatRows' : 'formatColumns');
  const lines = selectedLines(editor, axis);
  const hidden = (row ? view.layout.rows : view.layout.columns).flatMap((line) => {
    const index = 'row' in line ? line.row : line.col;
    return line.hidden && lines.some(([start, end]) => index <= end && (line.end ?? index) >= start)
      ? [[index, line.end ?? index] as const]
      : [];
  });
  const visibility: MenuEntry[] = [
    {
      disabled,
      label: `Hide ${contextLineName(editor, axis)}`,
      run: () =>
        editor.apply(
          lines.map(([start, end]) => ({
            type: row ? 'hideRows' : 'hideColumns',
            sheet,
            start,
            end,
          })),
        ),
    },
    ...(!hidden.length
      ? []
      : [
          {
            disabled,
            label: row ? 'Unhide Rows' : 'Unhide Columns',
            run: () =>
              editor.apply(
                hidden.map(([start, end]) => ({
                  type: row ? 'showRows' : 'showColumns',
                  sheet,
                  start,
                  end,
                })),
              ),
          },
        ]),
    {
      label: row ? 'Row Height' : 'Column Width',
      icon: row ? 'row-height' : 'column-width',
      submenu: [
        {
          label: 'AutoFit',
          disabled,
          icon: row ? 'autofit-row' : 'autofit-column',
          run: () =>
            editor.apply(
              fitOps(sheet, axis, lines, {
                cells: view.cells,
                formatAt: (r, c) => view.formats.at(r, c),
                merges: view.merges,
                columnWidth: (col) => columnAt(view.layout, col)?.width ?? DEFAULT_COLUMN_WIDTH,
              }),
            ),
        },
        {
          label: 'Custom',
          disabled,
          run: () => openDialog(editor, (close) => <SizeDialog axis={axis} close={close} />),
        },
      ],
    },
  ];
  return (
    <ContextMenu
      at={at}
      label={row ? 'Row actions' : 'Column actions'}
      onClose={onClose}
      sections={[
        clipboardItems(editor),
        [
          ...insertLineItems(editor, axis, true),
          deleteLineItem(editor, axis, true),
          clearContents(editor),
        ],
        visibility,
        [formatItem(editor), ...changesItems(editor)],
      ]}
    />
  );
}

// Row heights are in points; column widths count digits of the default font plus cell padding.
function SizeDialog({ axis, close }: { axis: Axis; close: () => void }) {
  const editor = useEditor();
  const [first] = span(editor, axis);
  const row = axis === 'row';
  const layout = editor.view.layout;
  const current = row
    ? (rowAt(layout, first)?.height ?? DEFAULT_ROW_HEIGHT) * 0.75
    : ((columnAt(layout, first)?.width ?? DEFAULT_COLUMN_WIDTH) - 5) / 7;
  const [text, setText] = useState(String(Number(current.toFixed(2))));
  const units = Number(text);
  const pixels = Math.round(row ? units / 0.75 : units * 7 + 5);
  const valid = text.trim() !== '' && units > 0 && pixels >= 2 && pixels <= 2000;
  const submit = () => {
    if (valid && editor.apply(resizeOps(editor.sheet, axis, selectedLines(editor, axis), pixels))) {
      close();
      editor.focusGrid();
    }
  };
  return (
    <RibbonDialog
      title={row ? 'Row Height' : 'Column Width'}
      close={close}
      action="OK"
      disabled={!valid}
      submit={submit}
    >
      <RibbonField label={row ? 'Row height in points' : 'Column width in characters'}>
        <input
          inputMode="decimal"
          value={text}
          onChange={(event) => setText(event.currentTarget.value)}
          autoFocus
        />
      </RibbonField>
    </RibbonDialog>
  );
}
