// Format Cells opens the requested tab in the All formatting options pane.

import { type BorderStyle, type CellFormat, type FormatPatch } from '@usual-office/core/sheets';
import { useId, useRef, useState } from 'react';

import { protectedSheet } from '../../protection/policy.ts';
import { BORDER_TOOLS, chooseBorderTool, useBorderDrawing } from '../../borders/drawing.ts';
import { DEFAULT_FONT_SIZE } from '../../cellStyle.ts';
import { type Editor, useEditor } from '../../editor.tsx';
import { Button, ComboBox, MenuButton } from '../../../editor/ribbon/controls.tsx';
import { activeFormat, parseSize, SIZES, stepSize } from './format.ts';
import { colorEntries } from './colors.tsx';
import { mergeEntries } from './merge.tsx';
import { applyBorders, BORDER_PRESETS, LINE_STYLES, LineSample } from './menus.tsx';
import { NumberPage } from './NumberPage.tsx';
import { OFFICE_FONTS } from './fonts.tsx';
import { Select } from '../Select.tsx';
import { openPane } from '../hosts.tsx';
import type { InScope } from '../../scope.ts';

export type FormatPage = 'number' | 'alignment' | 'font' | 'border' | 'protection';

const PAGES = [
  ['number', 'Number'],
  ['alignment', 'Alignment'],
  ['font', 'Font'],
  ['border', 'Border'],
  ['protection', 'Protection'],
] as const;

// Shared by every editor on the page: it only makes each opening's key unique.
let opened = 0;

/** Opens the requested formatting tab. */
export function openFormatCells(scope: InScope, page: FormatPage = 'number') {
  opened++;
  const key = opened;
  openPane(scope, {
    id: 'format-cells',
    title: 'All formatting options',
    back: (close) => close(),
    render: () => <FormatCells key={key} initial={page} />,
  });
}

/** Applies at once, keeping the keyboard in the pane. */
function patch(editor: Editor, format: FormatPatch) {
  editor.apply(
    editor.ranges.map((range) => ({ type: 'setFormat', sheet: editor.sheet, range, format })),
  );
}

function FormatCells({ initial }: { initial: FormatPage }) {
  const [page, setPage] = useState(initial);
  const id = useId();
  const tabs = useRef<Array<HTMLButtonElement | null>>([]);
  return (
    <>
      <div className="x-format-tabs" role="tablist" aria-label="Formatting options">
        {PAGES.map(([value, label], at) => (
          <button
            key={value}
            ref={(button) => {
              tabs.current[at] = button;
            }}
            id={`${id}-${value}`}
            type="button"
            role="tab"
            aria-selected={value === page}
            aria-controls={`${id}-panel-${value}`}
            tabIndex={value === page ? 0 : -1}
            onClick={() => setPage(value)}
            onKeyDown={(event) => {
              let next: number;
              switch (event.key) {
                case 'ArrowLeft':
                  next = (at + PAGES.length - 1) % PAGES.length;
                  break;
                case 'ArrowRight':
                  next = (at + 1) % PAGES.length;
                  break;
                case 'Home':
                  next = 0;
                  break;
                case 'End':
                  next = PAGES.length - 1;
                  break;
                default:
                  return;
              }
              event.preventDefault();
              tabs.current[next]?.click();
              tabs.current[next]?.focus();
            }}
          >
            {label}
          </button>
        ))}
      </div>
      {PAGES.map(([value]) => (
        <div
          key={value}
          className="x-pane-page"
          id={`${id}-panel-${value}`}
          role="tabpanel"
          hidden={value !== page}
          aria-labelledby={`${id}-${value}`}
        >
          {value === 'number' && page === value ? <NumberPage /> : null}
          {value === 'alignment' && page === value ? <AlignmentPage /> : null}
          {value === 'font' && page === value ? <FontPage /> : null}
          {value === 'protection' && page === value && <ProtectionPage />}
          {value === 'border' && page === value ? <BorderPage /> : null}
        </div>
      ))}
    </>
  );
}

function AlignmentPage() {
  const editor = useEditor();
  const format = activeFormat(editor);
  const rotation = format.rotation ?? 0;
  const [angle, setAngle] = useState<string>();
  return (
    <>
      <div className="x-format-columns">
        <label className="x-pane-field">
          Horizontal Alignment
          <Select
            aria-label="Horizontal Alignment"
            value={format.horizontalAlign ?? 'general'}
            onChange={(e) => {
              const v = e.currentTarget.value;
              patch(editor, {
                horizontalAlign:
                  v === 'general' ? null : (v as CellFormat['horizontalAlign'] & string),
              });
            }}
          >
            <option value="general">General</option>
            <option value="left">Left</option>
            <option value="center">Center</option>
            <option value="right">Right</option>
          </Select>
        </label>
        <label className="x-pane-field">
          Indent
          <input
            aria-label="Indent"
            type="number"
            min={0}
            max={15}
            value={format.indent ?? 0}
            onChange={(e) => {
              const n = Math.max(0, Math.min(15, Math.round(Number(e.currentTarget.value))));
              patch(editor, { indent: n === 0 ? null : n });
            }}
          />
        </label>
        <label className="x-pane-field">
          Vertical Alignment
          <Select
            aria-label="Vertical Alignment"
            value={format.verticalAlign ?? 'bottom'}
            onChange={(e) =>
              patch(editor, {
                verticalAlign: e.currentTarget.value as NonNullable<CellFormat['verticalAlign']>,
              })
            }
          >
            <option value="top">Top</option>
            <option value="middle">Middle</option>
            <option value="bottom">Bottom</option>
          </Select>
        </label>
      </div>
      <fieldset className="x-pane-field">
        <legend>Text control</legend>
        <div className="x-pane-buttons x-format-text-controls">
          <Button
            label="Wrap"
            text
            icon="wrap-text"
            pressed={format.wrap === 'wrap'}
            onClick={() => patch(editor, { wrap: format.wrap === 'wrap' ? null : 'wrap' })}
          />
          <MenuButton label="Merge" text icon="merge-center" menu={() => mergeEntries(editor)} />
          <Button
            label="Shrink to Fit"
            text
            pressed={format.wrap === 'shrink'}
            onClick={() => patch(editor, { wrap: format.wrap === 'shrink' ? null : 'shrink' })}
          />
        </div>
      </fieldset>
      <div className="x-format-columns x-orientation-controls">
        <label className="x-pane-field">
          Orientation (degrees)
          <input
            aria-label="Orientation (degrees)"
            type="number"
            min={-90}
            max={90}
            step={1}
            value={angle ?? String(typeof rotation === 'number' ? rotation : 0)}
            onChange={(e) => {
              const text = e.currentTarget.value;
              setAngle(text);
              const degrees = e.currentTarget.valueAsNumber;
              if (Number.isInteger(degrees) && degrees >= -90 && degrees <= 90)
                patch(editor, { rotation: degrees === 0 ? null : degrees });
            }}
            onBlur={() => setAngle(undefined)}
          />
        </label>
        <Button
          label="Vertical by Letter"
          icon="orient-vertical"
          text
          pressed={rotation === 'vertical'}
          onClick={() => patch(editor, { rotation: rotation === 'vertical' ? null : 'vertical' })}
        />
      </div>
    </>
  );
}

function FontPage() {
  const editor = useEditor();
  const format = activeFormat(editor);
  const size = format.fontSize ?? DEFAULT_FONT_SIZE;
  return (
    <>
      <label className="x-pane-field">
        Choose Font
        <Select
          aria-label="Choose Font"
          value={format.fontFamily ?? ''}
          onChange={(e) => patch(editor, { fontFamily: e.currentTarget.value || null })}
        >
          <option value="">Calibri (Body)</option>
          {OFFICE_FONTS.map((name) => (
            <option key={name} value={name}>
              {name}
            </option>
          ))}
        </Select>
      </label>
      <div className="x-format-font-options">
        <fieldset className="x-pane-field">
          <legend>Size</legend>
          <div className="x-pane-buttons">
            <ComboBox
              label="Font Size"
              value={String(size)}
              width={70}
              menuClassName="x-font-size-menu"
              menu={() =>
                SIZES.map((n) => ({
                  label: String(n),
                  checked: n === size,
                  run: () => patch(editor, { fontSize: n }),
                }))
              }
              onCommit={(text) => {
                const typed = parseSize(text);
                if (typed !== undefined) patch(editor, { fontSize: typed });
              }}
            />
            <Button
              label="Grow Font"
              icon="grow-font"
              onClick={() => patch(editor, { fontSize: stepSize(size, 1) })}
            />
            <Button
              label="Shrink Font"
              icon="shrink-font"
              onClick={() => patch(editor, { fontSize: stepSize(size, -1) })}
            />
          </div>
        </fieldset>
        <fieldset className="x-pane-field">
          <legend>Color</legend>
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
                onPick: (color) => patch(editor, { textColor: color }),
              })
            }
          />
        </fieldset>
      </div>
      <fieldset className="x-pane-field">
        <legend>Effects</legend>
        <div className="x-font-effects">
          <Button
            label="Bold"
            icon="bold"
            pressed={format.bold === true}
            onClick={() => patch(editor, { bold: format.bold ? null : true })}
          />
          <Button
            label="Italic"
            icon="italic"
            pressed={format.italic === true}
            onClick={() => patch(editor, { italic: format.italic ? null : true })}
          />
          <Button
            label="Underline"
            icon="underline"
            pressed={format.underline === true && !format.doubleUnderline}
            onClick={() =>
              patch(editor, {
                underline: format.underline && !format.doubleUnderline ? null : true,
                doubleUnderline: null,
              })
            }
          />
          <Button
            label="Double Underline"
            icon="double-underline"
            pressed={format.doubleUnderline === true}
            onClick={() =>
              patch(editor, {
                doubleUnderline: format.doubleUnderline ? null : true,
                underline: null,
              })
            }
          />
          <Button
            label="Strikethrough"
            icon="strikethrough"
            pressed={format.strikethrough === true}
            onClick={() => patch(editor, { strikethrough: format.strikethrough ? null : true })}
          />
          <Button
            label="Superscript"
            icon="superscript"
            pressed={format.baseline === 'superscript'}
            onClick={() =>
              patch(editor, { baseline: format.baseline === 'superscript' ? null : 'superscript' })
            }
          />
          <Button
            label="Subscript"
            icon="subscript"
            pressed={format.baseline === 'subscript'}
            onClick={() =>
              patch(editor, { baseline: format.baseline === 'subscript' ? null : 'subscript' })
            }
          />
        </div>
      </fieldset>
    </>
  );
}

function BorderPage() {
  const editor = useEditor();
  const format = activeFormat(editor);
  const [style, setStyle] = useState<BorderStyle>('solid');
  const [color, setColor] = useState('#000000');
  const drawing = useBorderDrawing(editor);
  return (
    <>
      <div className="x-pane-border-grid" role="group" aria-label="Presets">
        {BORDER_PRESETS.map(({ preset: value, name, icon }) => (
          <Button
            key={value}
            label={name}
            icon={icon}
            onClick={() => applyBorders(editor, value, { style, color })}
          />
        ))}
        {(
          [
            ['diagonalUp', 'Diagonal Up', 'border-diagonal-up'],
            ['diagonalDown', 'Diagonal Down', 'border-diagonal-down'],
          ] as const
        ).map(([side, name, icon]) => (
          <Button
            key={side}
            label={name}
            icon={icon}
            pressed={format[side] !== undefined}
            onClick={() => patch(editor, { [side]: format[side] ? null : { style, color } })}
          />
        ))}
      </div>
      <fieldset className="x-pane-field">
        <legend>Border options</legend>
        <div className="x-format-border-tools">
          {BORDER_TOOLS.map(({ mode, name, icon }) => (
            <Button
              key={mode}
              label={name}
              icon={icon}
              text
              pressed={drawing?.mode === mode}
              onClick={() => chooseBorderTool(editor, mode, { style, color })}
            />
          ))}
          <MenuButton
            label="Border Color"
            text
            icon="border-color"
            menuRole="dialog"
            menuClassName="x-color-menu"
            menu={() =>
              colorEntries({
                scope: editor,
                value: color,
                none: 'Automatic',
                onPick: (next) => setColor(next ?? '#000000'),
              })
            }
          />
        </div>
      </fieldset>
      <fieldset className="x-pane-field">
        <legend>Border Style</legend>
        <div className="x-pane-border-styles">
          {LINE_STYLES.map(({ style: value, label }) => (
            <Button
              key={value}
              label={label}
              icon={<LineSample style={value} width={110} />}
              pressed={value === style}
              onClick={() => setStyle(value)}
            />
          ))}
        </div>
      </fieldset>
    </>
  );
}

function ProtectionPage() {
  const editor = useEditor();
  const format = activeFormat(editor);
  return (
    <fieldset disabled={protectedSheet(editor)}>
      <legend>Protection</legend>
      <label>
        <input
          type="checkbox"
          checked={format.locked ?? true}
          onChange={(e) => patch(editor, { locked: e.target.checked })}
        />
        Locked
      </label>
      <label>
        <input
          type="checkbox"
          checked={format.hidden ?? false}
          onChange={(e) => patch(editor, { hidden: e.target.checked })}
        />
        Hidden
      </label>
      <p>These settings take effect when you protect the sheet.</p>
    </fieldset>
  );
}
