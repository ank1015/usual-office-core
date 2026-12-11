import { useState, useSyncExternalStore } from 'react';

import { DEFAULT_FONT_SIZE } from '../cellStyle.ts';
import { painting, snapshot, subscribe, togglePaint } from '../clipboard.ts';
import { useEditor } from '../editor.tsx';
import { Button, ComboBox, MenuButton } from '../../editor/ribbon/controls.tsx';
import { colorEntries } from '../ribbon/home/colors.tsx';
import {
  activeFormat,
  formatSelection,
  NUMBER_FORMATS,
  numberFormatName,
  parseSize,
  SIZES,
  toggle,
} from '../ribbon/home/format.ts';
import { fontDisplayName, fontEntries } from '../ribbon/home/fonts.tsx';
import {
  alignmentEntries,
  bordersEntries,
  BORDER_PRESETS,
  mergeEntries,
} from '../ribbon/home/menus.tsx';
import type { Border } from '@usual-office/core/sheets';

export function MiniToolbar() {
  const editor = useEditor();
  const format = activeFormat(editor);
  const size = format.fontSize ?? DEFAULT_FONT_SIZE;
  const painter = painting(useSyncExternalStore(subscribe, snapshot), editor);
  const [pen, setPen] = useState<Border>({ style: 'solid', color: '#000000' });
  function applyBorder(preset: (typeof BORDER_PRESETS)[number]) {
    editor.apply(
      editor.ranges.map((range) => ({
        type: 'applyBorderPreset',
        sheet: editor.sheet,
        range,
        preset: preset.preset,
        pen,
      })),
    );
    editor.focusGrid();
  }
  return (
    <div className="context-toolbar" role="toolbar" aria-label="Cell formatting">
      <ComboBox
        label="Font"
        value={fontDisplayName(format.fontFamily)}
        width={124}
        menuClassName="x-font-menu"
        menu={() => fontEntries(editor, format.fontFamily)}
        onCommit={(fontFamily) => formatSelection(editor, { fontFamily })}
      />
      <ComboBox
        label="Font Size"
        value={String(size)}
        width={56}
        menu={() =>
          SIZES.map((fontSize) => ({
            label: String(fontSize),
            checked: fontSize === size,
            run: () => formatSelection(editor, { fontSize }),
          }))
        }
        onCommit={(text) => {
          const fontSize = parseSize(text);
          if (fontSize !== undefined) formatSelection(editor, { fontSize });
        }}
      />
      <Button
        label="Bold"
        icon="bold"
        pressed={format.bold === true}
        onClick={() => toggle(editor, 'bold')}
      />
      <Button
        label="Italic"
        icon="italic"
        pressed={format.italic === true}
        onClick={() => toggle(editor, 'italic')}
      />
      <MenuButton
        label="Borders"
        icon="border-all"
        menuClassName="x-borders-menu"
        menu={() => bordersEntries(editor, pen, setPen, applyBorder)}
      />
      <MenuButton
        label="Fill Color"
        icon="fill-color"
        menuRole="dialog"
        menuClassName="x-color-menu"
        menu={() =>
          colorEntries({
            scope: editor,
            value: format.fillColor,
            none: 'No Fill',
            onPick: (fillColor) => formatSelection(editor, { fillColor }),
          })
        }
      />
      <MenuButton
        label="Font Color"
        icon="font-color"
        menuRole="dialog"
        menuClassName="x-color-menu"
        menu={() =>
          colorEntries({
            scope: editor,
            value: format.textColor,
            none: 'Automatic',
            onPick: (textColor) => formatSelection(editor, { textColor }),
          })
        }
      />
      <Button
        label="Format Painter"
        icon="format-painter"
        pressed={painter}
        onClick={() => togglePaint(editor)}
      />
      <MenuButton
        label="Alignment"
        icon={`align-${format.horizontalAlign ?? 'left'}`}
        menuClassName="x-alignment-menu"
        menu={() => alignmentEntries(editor)}
      />
      <MenuButton label="Merge & Center" icon="merge-center" menu={() => mergeEntries(editor)} />
      <MenuButton
        label="Number Format"
        icon="nf-general"
        menu={() =>
          NUMBER_FORMATS.map(({ name, icon, format: make }) => ({
            label: name,
            icon,
            checked: numberFormatName(format.numberFormat) === name,
            run: () => formatSelection(editor, { numberFormat: make() }),
          }))
        }
      />
    </div>
  );
}
