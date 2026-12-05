// Home, as Excel for the web's simplified ribbon has it (spec/reference/excel, 01–03, 20, 21,
// 30–44): Undo · Paste · Cut · Copy · Format Painter | Font · Size · Bold · Borders · Fill Color
// · Font Color · More Font Options | Alignment · Wrap Text · Merge & Center | Number Format · Accounting ·
// Decrease and Increase Decimal | Conditional Formatting · Cell Styles · Format As Table |
// Insert · Format (Delete in ⋯) | AutoSum · Sort & Filter · Find & Select (Clear in ⋯).

import { type Border, formatNumber, type NumberFormat } from '@usual-office/core/sheets';
import { type CSSProperties, useEffect, useState, useSyncExternalStore } from 'react';

import { DEFAULT_FONT_SIZE } from '../cellStyle.ts';
import {
  copyFromMenu,
  paintSelection,
  painting,
  pasteFromMenu,
  snapshot,
  subscribe,
  togglePaint,
} from '../clipboard.ts';
import { useEditor } from '../editor.tsx';
import {
  Button,
  ComboBox,
  Gallery,
  Group,
  Joined,
  MenuButton,
  RibbonTab,
  SplitButton,
} from './controls.tsx';
import { colorEntries } from './home/colors.tsx';
import {
  activeCell,
  activeFormat,
  changePlaces,
  formatSelection,
  NUMBER_FORMATS,
  numberFormatName,
  parseSize,
  SIZES,
  toggle,
} from './home/format.ts';
import { fontDisplayName, fontEntries } from './home/fonts.tsx';
import {
  accountingEntries,
  accountingFormat,
  alignmentEntries,
  autoSum,
  autoSumEntries,
  bordersEntries,
  BORDER_PRESETS,
  cellStylesEntries,
  clearEntries,
  conditionalEntries,
  deleteEntries,
  findEntries,
  formatEntries,
  formatTableEntries,
  insertCells,
  insertEntries,
  mergeEntries,
  mergeOrUnmerge,
  moreFontEntries,
  openHighlightRules,
  pasteEntries,
  sortFilterEntries,
} from './home/menus.tsx';
import { openFormatCells } from './home/FormatCellsPane.tsx';

const DEFAULT_PEN: Border = { style: 'solid', color: '#000000' };
/** What Borders' main part draws until another is chosen: Excel's Bottom Border. */
const BOTTOM_BORDER = { preset: 'bottom', name: 'Bottom Border', icon: 'border-bottom' } as const;

/** Paint format waits for the next selection, then gives it the format it took, once. */
function usePaintFormat() {
  const editor = useEditor();
  const waiting = painting(useSyncExternalStore(subscribe, snapshot), editor);
  // A selection dragged with the pointer is made when the button is let go, not before.
  const [pressed, setPressed] = useState(false);
  useEffect(() => {
    if (!waiting) return;
    const press = () => setPressed(true);
    const release = () => setPressed(false);
    // Captured, so it is known before the grid's own handler changes the selection.
    window.addEventListener('pointerdown', press, true);
    window.addEventListener('pointerup', release);
    window.addEventListener('pointercancel', release);
    return () => {
      window.removeEventListener('pointerdown', press, true);
      window.removeEventListener('pointerup', release);
      window.removeEventListener('pointercancel', release);
    };
  }, [waiting]);
  useEffect(() => {
    if (waiting && !pressed) paintSelection(editor);
  }, [waiting, pressed, editor]);
  return waiting;
}

export function HomeRibbon() {
  const editor = useEditor();
  const format = activeFormat(editor);
  const value = activeCell(editor)?.value;
  const example = (shown: NumberFormat | null) =>
    value?.type === 'number'
      ? formatNumber(value.value, shown ?? undefined).text.trim()
      : undefined;
  const painterOn = usePaintFormat();
  // What the main parts of Borders, Fill Color and Font Color apply: the last chosen, as Excel.
  const [border, setBorder] = useState<(typeof BORDER_PRESETS)[number]>(BOTTOM_BORDER);
  const [pen, setPen] = useState<Border>(DEFAULT_PEN);
  const [fill, setFill] = useState('#ffff00');
  const [fontColor, setFontColor] = useState('#ff0000');
  const size = format.fontSize ?? DEFAULT_FONT_SIZE;
  const wrapped = format.wrap === 'wrap';

  function copyCells(cut: boolean) {
    copyFromMenu(editor, cut);
    editor.focusGrid();
  }

  const applyBorder = (preset: (typeof BORDER_PRESETS)[number]) => {
    setBorder(preset);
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
  };

  return (
    <RibbonTab label="Formatting">
      <Group name="Clipboard">
        <SplitButton
          label="Undo"
          icon="undo"
          shortcut="mod+z"
          disabled={!editor.canUndo}
          arrowDisabled={!editor.canUndo && !editor.canRedo}
          onClick={editor.undo}
          menu={() => [
            {
              label: 'Undo',
              icon: 'undo',
              shortcut: 'mod+z',
              disabled: !editor.canUndo,
              run: editor.undo,
            },
            {
              label: 'Redo',
              icon: 'redo',
              shortcut: 'mod+y',
              disabled: !editor.canRedo,
              run: editor.redo,
            },
          ]}
        />
        <SplitButton
          label="Paste"
          icon="paste"
          shortcut="mod+v"
          onClick={() => void pasteFromMenu(editor, 'all')}
          menu={() => pasteEntries(editor)}
        />
        <Button label="Cut" icon="cut" shortcut="mod+x" onClick={() => copyCells(true)} />
        <Button label="Copy" icon="copy" shortcut="mod+c" onClick={() => copyCells(false)} />
        <Button
          label="Format Painter"
          icon="format-painter"
          pressed={painterOn}
          onClick={() => togglePaint(editor)}
        />
      </Group>
      <Group name="Font">
        <Joined>
          <ComboBox
            label="Font"
            value={fontDisplayName(format.fontFamily)}
            width={127}
            menuClassName="x-font-menu"
            menu={() => fontEntries(editor, format.fontFamily)}
            onCommit={(name) => formatSelection(editor, { fontFamily: name })}
          />
          <ComboBox
            label="Font Size"
            value={String(size)}
            width={56}
            menu={() =>
              SIZES.map((s) => ({
                label: String(s),
                checked: s === size,
                run: () => formatSelection(editor, { fontSize: s }),
              }))
            }
            onCommit={(text) => {
              const typed = parseSize(text);
              // Not given the keyboard back here: the box may be left for another input.
              if (typed !== undefined)
                editor.apply(
                  editor.ranges.map((range) => ({
                    type: 'setFormat',
                    sheet: editor.sheet,
                    range,
                    format: { fontSize: typed },
                  })),
                );
            }}
          />
        </Joined>
        <Button
          label="Bold"
          icon="bold"
          shortcut="mod+b"
          pressed={format.bold === true}
          onClick={() => toggle(editor, 'bold')}
        />
        <SplitButton
          label="Borders"
          icon={border.icon}
          tooltip={border.name}
          onClick={() => applyBorder(border)}
          menuClassName="x-borders-menu"
          menu={() => bordersEntries(editor, pen, setPen, applyBorder)}
        />
        <SplitButton
          label="Fill Color"
          icon="fill-color"
          style={{ '--swatch': fill } as CSSProperties}
          onClick={() => formatSelection(editor, { fillColor: fill })}
          menuRole="dialog"
          menuClassName="x-color-menu"
          menu={() =>
            colorEntries({
              value: format.fillColor,
              none: 'No Fill',
              highlight: () => openHighlightRules(editor),
              onPick: (color) => {
                if (color !== null) setFill(color);
                formatSelection(editor, { fillColor: color });
              },
            })
          }
        />
        <SplitButton
          label="Font Color"
          icon="font-color"
          style={{ '--swatch': fontColor } as CSSProperties}
          onClick={() => formatSelection(editor, { textColor: fontColor })}
          menuRole="dialog"
          menuClassName="x-color-menu"
          menu={() =>
            colorEntries({
              value: format.textColor,
              none: 'Automatic',
              onPick: (color) => {
                if (color !== null) setFontColor(color);
                formatSelection(editor, { textColor: color });
              },
            })
          }
        />
        <MenuButton
          label="More Font Options"
          icon="more"
          chevron={false}
          menu={() => moreFontEntries(editor)}
        />
      </Group>
      <Group name="Alignment">
        <MenuButton
          label="Alignment"
          icon={`align-${format.horizontalAlign ?? 'left'}`}
          menuClassName="x-alignment-menu"
          menu={() => alignmentEntries(editor)}
        />
        <Button
          label="Wrap Text"
          icon="wrap-text"
          pressed={wrapped}
          onClick={() => formatSelection(editor, { wrap: wrapped ? null : 'wrap' })}
        />
        <SplitButton
          label="Merge & Center"
          icon="merge-center"
          onClick={() => mergeOrUnmerge(editor)}
          menu={() => mergeEntries(editor)}
        />
      </Group>
      <Group name="Number">
        <ComboBox
          label="Number Format"
          value={numberFormatName(format.numberFormat)}
          width={127}
          menuClassName="x-number-menu"
          menu={() => [
            ...NUMBER_FORMATS.map(({ name, icon, format: make }) => ({
              label: name,
              icon,
              checked: numberFormatName(format.numberFormat) === name,
              // The active cell's number in each, as Excel's desktop list shows it.
              note: example(make()),
              run: () => formatSelection(editor, { numberFormat: make() }),
            })),
            { type: 'divider' as const },
            { label: 'More Number Formats...', run: () => openFormatCells('number') },
          ]}
          onCommit={(text) => {
            const found = NUMBER_FORMATS.find((f) => f.name.toLowerCase() === text.toLowerCase());
            if (found !== undefined) formatSelection(editor, { numberFormat: found.format() });
            else editor.focusGrid();
          }}
        />
        <SplitButton
          label="Accounting Number Format"
          icon="accounting"
          onClick={() =>
            formatSelection(editor, { numberFormat: accountingFormat('accountingDollar') })
          }
          menu={() => accountingEntries(editor)}
        />
        <Button
          label="Decrease Decimal"
          icon="decrease-decimal"
          onClick={() => changePlaces(editor, false)}
        />
        <Button
          label="Increase Decimal"
          icon="increase-decimal"
          onClick={() => changePlaces(editor, true)}
        />
      </Group>
      <Group name="Styles">
        <MenuButton
          label="Conditional Formatting"
          icon="conditional-formatting"
          menu={() => conditionalEntries(editor)}
        />
        <Gallery
          label="Cell Styles"
          icon="cell-styles"
          menuClassName="x-cell-styles"
          menu={() => cellStylesEntries(editor)}
        />
        <Gallery
          label="Format As Table"
          icon="format-as-table"
          menuClassName="x-table-styles"
          menu={() => formatTableEntries(editor)}
        />
      </Group>
      <Group
        name="Cells"
        more={<MenuButton label="Delete" icon="delete-cells" menu={() => deleteEntries(editor)} />}
      >
        <SplitButton
          label="Insert"
          icon="insert-cells"
          onClick={() => insertCells(editor)}
          menu={() => insertEntries(editor)}
        />
        <MenuButton label="Format" icon="format-cells" menu={() => formatEntries(editor)} />
      </Group>
      <Group
        name="Editing"
        more={<MenuButton label="Clear" icon="clear" menu={() => clearEntries(editor)} />}
      >
        <SplitButton
          label="AutoSum"
          icon="autosum"
          shortcut="alt+="
          onClick={() => autoSum(editor, 'SUM')}
          menu={() => autoSumEntries(editor)}
        />
        <MenuButton
          label="Sort & Filter"
          icon="sort-filter"
          menu={() => sortFilterEntries(editor)}
        />
        <MenuButton label="Find & Select" icon="find" menu={() => findEntries(editor)} />
      </Group>
    </RibbonTab>
  );
}
