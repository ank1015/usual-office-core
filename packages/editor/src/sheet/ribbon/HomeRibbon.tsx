import { may, protectedSheet, selectionEditable } from '../protection/policy.ts';
// Home, as Excel for the web's simplified ribbon has it (spec/reference/excel, 01–03, 20, 21,
// 30–44): Undo · Paste · Cut · Copy · Format Painter | Font · Size · Bold · Borders · Fill Color
// · Font Color · More Font Options | Alignment · Wrap Text · Merge & Center | Number Format · Accounting ·
// Decrease and Increase Decimal | Conditional Formatting · Cell Styles · Format As Table |
// Insert · Format (Delete in ⋯) | AutoSum · Sort & Filter · Find & Select (Clear in ⋯).

import type { Border } from '@usual-office/core/sheets';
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
import { applyDrawingFormat } from './insert/drawingActions.ts';
import { useObjects } from './insert/objectStore.ts';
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
} from '../../editor/ribbon/controls.tsx';
import { fillEntries } from './home/fill.tsx';
import { colorEntries } from './home/colors.tsx';
import {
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
  applyBorders,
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
import { openFormatCells } from './home/formatCells.ts';
import { inEditor } from '../scope.ts';
import { BuiltIn } from '../../extensions/BuiltIn.tsx';

const DEFAULT_PEN: Border = { style: 'solid', color: '#000000' };
/** What Borders' main part draws until another is chosen: Excel's Bottom Border. */
const BOTTOM_BORDER = { preset: 'bottom', name: 'Bottom Border', icon: 'border-bottom' } as const;

/** Whether Format Painter waits for a selection to paint. */
function usePainting() {
  return painting(useSyncExternalStore(subscribe, snapshot), useEditor());
}

/**
 * Paint format waits for the next selection, then gives it the format it took, once. Drawn
 * with the ribbon, not in Home: it watches the selection whichever tab is shown.
 */
export function PaintFormat() {
  const editor = useEditor();
  const waiting = usePainting();
  // A selection dragged with the pointer is made when the button is let go, not before.
  const [pressed, setPressed] = useState(false);
  useEffect(() => {
    if (!waiting) return;
    const press = (e: PointerEvent) => {
      if (inEditor(editor, e)) setPressed(true);
    };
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
  }, [waiting, editor]);
  useEffect(() => {
    if (waiting && !pressed) paintSelection(editor);
  }, [waiting, pressed, editor]);
  return null;
}

export function HomeRibbon() {
  const editor = useEditor();
  useObjects();
  const format = activeFormat(editor);
  const painterOn = usePainting();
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
    applyBorders(editor, preset.preset, pen);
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
          disabled={!selectionEditable(editor)}
          icon="paste"
          shortcut="mod+v"
          onClick={() => void pasteFromMenu(editor, 'all')}
          menu={() => pasteEntries(editor)}
        />
        <Button
          label="Cut"
          disabled={!selectionEditable(editor)}
          icon="cut"
          shortcut="mod+x"
          onClick={() => copyCells(true)}
        />
        <Button label="Copy" icon="copy" shortcut="mod+c" onClick={() => copyCells(false)} />
        <Button
          label="Format Painter"
          disabled={!may(editor, 'formatCells')}
          icon="format-painter"
          pressed={painterOn}
          onClick={() => togglePaint(editor)}
        />
      </Group>
      <Group name="Font">
        <Joined>
          <ComboBox
            label="Font"
            disabled={!may(editor, 'formatCells')}
            value={fontDisplayName(format.fontFamily)}
            width={127}
            menuClassName="x-font-menu"
            menu={() => fontEntries(editor, format.fontFamily)}
            onCommit={(name) => formatSelection(editor, { fontFamily: name })}
          />
          <ComboBox
            label="Font Size"
            disabled={!may(editor, 'formatCells')}
            menuClassName="x-font-size-menu"
            value={String(size)}
            width={48}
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
              if (
                typed !== undefined &&
                applyDrawingFormat(editor, { fontSize: typed }) === undefined
              )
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
          disabled={!may(editor, 'formatCells')}
          icon="bold"
          shortcut="mod+b"
          pressed={format.bold === true}
          onClick={() => toggle(editor, 'bold')}
        />
        <SplitButton
          label="Borders"
          disabled={!may(editor, 'formatCells')}
          icon={border.icon}
          tooltip={border.name}
          onClick={() => applyBorder(border)}
          menuClassName="x-borders-menu"
          menu={() => bordersEntries(editor, pen, setPen, applyBorder)}
          arrowDisabled={!may(editor, 'formatCells')}
        />
        <SplitButton
          label="Fill Color"
          disabled={!may(editor, 'formatCells')}
          icon="fill-color"
          style={{ '--swatch': fill } as CSSProperties}
          onClick={() => formatSelection(editor, { fillColor: fill })}
          menuRole="dialog"
          menuClassName="x-color-menu"
          menu={() =>
            colorEntries({
              scope: editor,
              value: format.fillColor,
              none: 'No Fill',
              highlight: () => openHighlightRules(editor),
              onPick: (color) => {
                if (color !== null) setFill(color);
                formatSelection(editor, { fillColor: color });
              },
            })
          }
          arrowDisabled={!may(editor, 'formatCells')}
        />
        <SplitButton
          label="Font Color"
          disabled={!may(editor, 'formatCells')}
          icon="font-color"
          style={{ '--swatch': fontColor } as CSSProperties}
          onClick={() => formatSelection(editor, { textColor: fontColor })}
          menuRole="dialog"
          menuClassName="x-color-menu"
          menu={() =>
            colorEntries({
              scope: editor,
              value: format.textColor,
              none: 'Automatic',
              onPick: (color) => {
                if (color !== null) setFontColor(color);
                formatSelection(editor, { textColor: color });
              },
            })
          }
          arrowDisabled={!may(editor, 'formatCells')}
        />
        <MenuButton
          label="More Font Options"
          disabled={!may(editor, 'formatCells')}
          icon="more"
          chevron={false}
          menu={() => moreFontEntries(editor)}
        />
      </Group>
      <Group name="Alignment">
        <MenuButton
          label="Alignment"
          disabled={!may(editor, 'formatCells')}
          icon={`align-${format.horizontalAlign ?? 'left'}`}
          menuClassName="x-alignment-menu"
          menu={() => alignmentEntries(editor)}
        />
        <Button
          label="Wrap Text"
          disabled={!may(editor, 'formatCells')}
          icon="wrap-text"
          pressed={wrapped}
          onClick={() => formatSelection(editor, { wrap: wrapped ? null : 'wrap' })}
        />
        <SplitButton
          label="Merge & Center"
          disabled={protectedSheet(editor)}
          icon="merge-center"
          onClick={() => mergeOrUnmerge(editor)}
          menu={() => mergeEntries(editor)}
          arrowDisabled={protectedSheet(editor)}
        />
      </Group>
      <Group name="Number">
        <ComboBox
          label="Number Format"
          disabled={!may(editor, 'formatCells')}
          value={numberFormatName(format.numberFormat)}
          width={127}
          menuClassName="x-number-menu"
          menu={() => [
            ...NUMBER_FORMATS.map(({ name, icon, format: make }) => ({
              label: name,
              icon,
              checked: numberFormatName(format.numberFormat) === name,
              run: () => formatSelection(editor, { numberFormat: make() }),
            })),
            { type: 'divider' as const },
            { label: 'More Number Formats...', run: () => openFormatCells(editor, 'number') },
          ]}
          onCommit={(text) => {
            const found = NUMBER_FORMATS.find((f) => f.name.toLowerCase() === text.toLowerCase());
            if (found !== undefined) formatSelection(editor, { numberFormat: found.format() });
            else editor.focusGrid();
          }}
        />
        <SplitButton
          label="Accounting Number Format"
          disabled={!may(editor, 'formatCells')}
          icon="accounting"
          onClick={() =>
            formatSelection(editor, { numberFormat: accountingFormat('accountingDollar') })
          }
          menu={() => accountingEntries(editor)}
          arrowDisabled={!may(editor, 'formatCells')}
        />
        <Button
          label="Decrease Decimal"
          disabled={!may(editor, 'formatCells')}
          icon="decrease-decimal"
          onClick={() => changePlaces(editor, false)}
        />
        <Button
          label="Increase Decimal"
          disabled={!may(editor, 'formatCells')}
          icon="increase-decimal"
          onClick={() => changePlaces(editor, true)}
        />
      </Group>
      <Group name="Styles">
        <MenuButton
          label="Conditional Formatting"
          disabled={!may(editor, 'formatCells')}
          icon="conditional-formatting"
          menu={() => conditionalEntries(editor)}
        />
        <Gallery
          label="Format As Table"
          disabled={protectedSheet(editor)}
          icon="format-as-table"
          menuClassName="x-table-styles"
          menu={() => formatTableEntries(editor)}
        />
        <Gallery
          label="Cell Styles"
          disabled={!may(editor, 'formatCells')}
          icon="cell-styles"
          menuClassName="x-cell-styles"
          menu={() => cellStylesEntries(editor)}
        />
      </Group>
      <Group name="Cells">
        <SplitButton
          label="Insert"
          disabled={protectedSheet(editor)}
          icon="insert-cells"
          onClick={() => insertCells(editor)}
          menu={() => insertEntries(editor)}
        />
        <MenuButton label="Delete" icon="delete-cells" menu={() => deleteEntries(editor)} />
        <MenuButton label="Format" icon="format-cells" menu={() => formatEntries(editor)} />
      </Group>
      <Group
        name="Editing"
        more={
          <>
            <MenuButton label="Clear" icon="clear" menu={() => clearEntries(editor)} />
            <MenuButton label="Fill" icon="data:arrow-down" menu={() => fillEntries(editor)} />
          </>
        }
      >
        <SplitButton
          label="AutoSum"
          disabled={!selectionEditable(editor)}
          icon="autosum"
          shortcut="alt+="
          onClick={() => autoSum(editor, 'SUM')}
          menu={() => autoSumEntries(editor)}
          arrowDisabled={!selectionEditable(editor)}
        />
        <MenuButton
          label="Sort & Filter"
          icon="sort-filter"
          menu={() => sortFilterEntries(editor)}
        />
        <BuiltIn name="usual-office.find">
          <MenuButton label="Find & Select" icon="find" menu={() => findEntries(editor)} />
        </BuiltIn>
      </Group>
    </RibbonTab>
  );
}
