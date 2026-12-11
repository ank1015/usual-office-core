import { toA1 } from '@usual-office/core/sheets';
import { setFocusView } from '../../doc/focusView.ts';
import { ZOOM_PRESETS } from '../bottom/zoom.ts';
import { type Editor, useEditor } from '../editor.tsx';
import { setViewOptions, useViewOptions } from '../viewOptions.ts';
import {
  Button,
  ComboBox,
  Group,
  MenuButton,
  RibbonTab,
  type MenuEntry,
} from '../../editor/ribbon/controls.tsx';
import { instanceIn } from '../scope.ts';

function freeze(editor: Editor, rows: number, columns: number) {
  editor.apply({
    type: 'freeze',
    sheet: editor.sheet,
    rows: Math.min(rows, 100),
    columns: Math.min(columns, 100),
  });
  editor.focusGrid();
}

function freezeEntries(editor: Editor): MenuEntry[] {
  const { frozenRows, frozenColumns } = editor.view.layout;
  const { row, col } = editor.selection.active;
  const choices: MenuEntry[] = [
    {
      label: 'Freeze at selection',
      icon: 'file:freeze-panes',
      checked: row > 0 && col > 0 && row === frozenRows && col === frozenColumns,
      disabled: row === 0 && col === 0,
      keywords: ['freeze panes', 'lock rows', 'lock columns'],
      run: () => freeze(editor, row, col),
    },
    { type: 'divider' },
    {
      label: 'Top Row',
      icon: 'file:freeze-top-row',
      checked: frozenRows === 1,
      keywords: ['Freeze Top Row'],
      run: () => freeze(editor, 1, frozenColumns),
    },
    {
      label: `Up to Row ${row + 1}`,
      checked: row > 0 && frozenRows === row + 1,
      run: () => freeze(editor, row + 1, frozenColumns),
    },
    {
      label: 'First Column',
      icon: 'file:freeze-first-column',
      checked: frozenColumns === 1,
      keywords: ['Freeze First Column'],
      run: () => freeze(editor, frozenRows, 1),
    },
    {
      label: `Up to Column ${toA1(0, col).slice(0, -1)}`,
      checked: col > 0 && frozenColumns === col + 1,
      run: () => freeze(editor, frozenRows, col + 1),
    },
    ...(frozenRows || frozenColumns
      ? [
          { type: 'divider' } as const,
          {
            label: 'Unfreeze Panes',
            icon: 'file:unfreeze',
            run: () => freeze(editor, 0, 0),
          },
        ]
      : []),
  ];
  return choices.map((entry) =>
    'checked' in entry && entry.checked ? { ...entry, icon: 'checkmark' } : entry,
  );
}

const OPTIONS = [
  ['headings', 'Headings'],
  ['gridlines', 'Gridlines'],
  ['formulaBar', 'Formula Bar'],
] as const;

export function ViewRibbon() {
  const editor = useEditor();
  const options = useViewOptions();
  const percent = Math.round(editor.zoom * 100);
  function zoomTo(next: number) {
    if (!Number.isFinite(next)) return;
    editor.setZoom(next / 100);
    editor.focusGrid();
  }
  return (
    <RibbonTab>
      <Group name="Zoom">
        <ComboBox
          label="Zoom"
          menuLabel="Zoom presets"
          value={`${percent}%`}
          width={84}
          onCommit={(text) => zoomTo(Number(text.replace(/%$/, '')))}
          menu={() =>
            ZOOM_PRESETS.map((value) => ({
              label: `${value}%`,
              keywords: [`zoom ${value}%`, `zoom to ${value}%`],
              run: () => zoomTo(value),
            }))
          }
        />
        <Button label="100%" text onClick={() => zoomTo(100)} />
        <Button
          label="Zoom to Selection"
          icon="file:zoom"
          text
          onClick={() => editor.zoomToSelection.current?.()}
        />
      </Group>
      <Group name="Window">
        <MenuButton
          label="Freeze Panes"
          icon="file:freeze-panes"
          text
          menu={() => freezeEntries(editor)}
        />
        <Button
          label="Full Screen"
          icon="full-screen"
          text
          onClick={() => {
            setFocusView(true, instanceIn(editor));
            editor.focusGrid();
          }}
        />
      </Group>
      <Group name="Show">
        {OPTIONS.map(([key, name]) => (
          <Button
            key={key}
            label={name}
            icon="checkmark"
            text
            pressed={options[key]}
            keywords={[`${options[key] ? 'hide' : 'show'} ${name.toLowerCase()}`]}
            onClick={() => {
              setViewOptions(
                editor.workbookId,
                editor.sheet,
                { [key]: !options[key] },
                editor.view.layout.view?.gridlines,
              );
              editor.focusGrid();
            }}
          />
        ))}
      </Group>
    </RibbonTab>
  );
}
