// Format Cells, as Excel for the web has it (50): a task pane of cards, Number, Alignment, Font
// and Border, each opening its page. What is changed there applies at once to the selection.

import {
  type BorderStyle,
  type CellFormat,
  type FormatPatch,
  formatNumber,
  isValidNumberFormat,
  type NumberFormat,
  numberFormatPattern,
} from '@usual-office/core/sheets';
import { useState } from 'react';

import { DEFAULT_FONT_SIZE } from '../../cellStyle.ts';
import { type Editor, useEditor } from '../../editor.tsx';
import { Button, ComboBox, MenuButton, openPane } from '../controls.tsx';
import { Icon } from '../Icon.tsx';
import {
  activeCell,
  activeFormat,
  NUMBER_FORMATS,
  numberFormatName,
  parseSize,
  SIZES,
  stepSize,
} from './format.ts';
import { colorEntries } from './colors.tsx';
import { mergeEntries } from './merge.tsx';
import { applyBorders, BORDER_PRESETS, LINE_STYLES, LineSample } from './menus.tsx';
import { OFFICE_FONTS } from './fonts.tsx';
import { Select } from '../Select.tsx';

export type FormatPage = 'number' | 'alignment' | 'font' | 'border';

const CARDS: { page: FormatPage; title: string; text: string; icon: string }[] = [
  {
    page: 'number',
    title: 'Number',
    text: 'Format numbers as currency, date etc.',
    icon: 'nf-number',
  },
  { page: 'alignment', title: 'Alignment', text: 'Align and rotate Text', icon: 'more-alignment' },
  {
    page: 'font',
    title: 'Font',
    text: 'Font styles, weights, colors and sizes',
    icon: 'font-styles',
  },
  { page: 'border', title: 'Border', text: 'Format Cell border styles', icon: 'more-borders' },
];

let opened = 0;

/** Opens the Format Cells pane, on a page or on its cards. */
export function openFormatCells(page?: FormatPage) {
  opened++;
  const key = opened;
  openPane({
    id: 'format-cells',
    title: 'Format Cells',
    render: () => <FormatCells key={key} initial={page} />,
  });
}

/** Applies at once, keeping the keyboard in the pane. */
function patch(editor: Editor, format: FormatPatch) {
  editor.apply(
    editor.ranges.map((range) => ({ type: 'setFormat', sheet: editor.sheet, range, format })),
  );
}

function FormatCells({ initial }: { initial: FormatPage | undefined }) {
  const [page, setPage] = useState(initial);
  if (page === undefined)
    return (
      <div className="x-pane-cards">
        <p className="x-pane-caption">Formatting Options</p>
        {CARDS.map((card) => (
          <button
            key={card.page}
            type="button"
            className="x-pane-card"
            aria-label={card.title}
            onClick={() => setPage(card.page)}
          >
            <Icon icon={card.icon} />
            <span>
              <strong>{card.title}</strong>
              <small>{card.text}</small>
            </span>
            <Icon icon="chevron-right" size={16} />
          </button>
        ))}
      </div>
    );
  const title = CARDS.find((c) => c.page === page)?.title ?? '';
  return (
    <div className="x-pane-page">
      <button type="button" className="x-pane-back" onClick={() => setPage(undefined)}>
        <Icon icon="chevron-left" size={16} />
        {title}
      </button>
      {page === 'number' ? <NumberPage /> : null}
      {page === 'alignment' ? <AlignmentPage /> : null}
      {page === 'font' ? <FontPage /> : null}
      {page === 'border' ? <BorderPage /> : null}
    </div>
  );
}

/** What the custom format's preview shows when the active cell holds no number. */
const SAMPLE = 1235.98;

function NumberPage() {
  const editor = useEditor();
  const format: NumberFormat | undefined = activeFormat(editor).numberFormat;
  const shown = numberFormatName(format);
  const [pattern, setPattern] = useState(() =>
    format === undefined ? '' : (numberFormatPattern(format) ?? ''),
  );
  const valid = isValidNumberFormat(pattern);
  const value = activeCell(editor)?.value;
  const number = value?.type === 'number' ? value.value : SAMPLE;
  const preview = valid ? formatNumber(number, { kind: 'custom', pattern }) : undefined;
  return (
    <>
      <fieldset className="x-pane-field">
        <legend>Category</legend>
        <div className="x-pane-options" role="radiogroup" aria-label="Category">
          {NUMBER_FORMATS.map(({ name, format: make }) => (
            <label key={name}>
              <input
                type="radio"
                name="number-category"
                checked={shown === name}
                onChange={() => patch(editor, { numberFormat: make() })}
              />
              {name}
            </label>
          ))}
        </div>
      </fieldset>
      <form
        className="x-pane-field"
        onSubmit={(e) => {
          e.preventDefault();
          if (valid) patch(editor, { numberFormat: { kind: 'custom', pattern } });
        }}
      >
        <label htmlFor="custom-number-format">Custom</label>
        <input
          id="custom-number-format"
          aria-label="Custom number format"
          aria-invalid={pattern !== '' && !valid}
          value={pattern}
          spellCheck={false}
          autoComplete="off"
          onChange={(e) => setPattern(e.currentTarget.value)}
        />
        <output
          aria-label="Preview"
          style={preview?.color === undefined ? undefined : { color: preview.color }}
        >
          {preview?.text}
        </output>
        <button type="submit" className="x-pane-primary" disabled={!valid}>
          Apply
        </button>
      </form>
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
      <label className="x-pane-field">
        Horizontal
        <Select
          aria-label="Horizontal"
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
        Vertical
        <Select
          aria-label="Vertical"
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
      <fieldset className="x-pane-field">
        <legend>Text control</legend>
        <div className="x-pane-buttons">
          <Button
            label="Wrap Text"
            text
            icon="wrap-text"
            pressed={format.wrap === 'wrap'}
            onClick={() => patch(editor, { wrap: format.wrap === 'wrap' ? null : 'wrap' })}
          />
          <Button
            label="Shrink to Fit"
            text
            pressed={format.wrap === 'shrink'}
            onClick={() => patch(editor, { wrap: format.wrap === 'shrink' ? null : 'shrink' })}
          />
          <MenuButton label="Merge" text icon="merge-center" menu={() => mergeEntries(editor)} />
        </div>
      </fieldset>
      <label className="x-pane-field x-pane-check">
        <input
          type="checkbox"
          checked={rotation === 'vertical'}
          onChange={(e) => patch(editor, { rotation: e.currentTarget.checked ? 'vertical' : null })}
        />
        Vertical text
      </label>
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
        Font
        <Select
          aria-label="Font"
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
      <MenuButton
        label="Font Color"
        text
        icon="font-color"
        menuRole="dialog"
        menuClassName="x-color-menu"
        menu={() =>
          colorEntries({
            value: format.textColor,
            none: 'Automatic',
            onPick: (color) => patch(editor, { textColor: color }),
          })
        }
      />
      <fieldset className="x-pane-field">
        <legend>Effects</legend>
        <div className="x-pane-buttons">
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
        </div>
        <label className="x-pane-check">
          <input
            type="checkbox"
            checked={format.strikethrough === true}
            onChange={(e) =>
              patch(editor, { strikethrough: e.currentTarget.checked ? true : null })
            }
          />
          Strikethrough
        </label>
        <label className="x-pane-check">
          <input
            type="checkbox"
            checked={format.baseline === 'superscript'}
            onChange={(e) =>
              patch(editor, { baseline: e.currentTarget.checked ? 'superscript' : null })
            }
          />
          Superscript
        </label>
        <label className="x-pane-check">
          <input
            type="checkbox"
            checked={format.baseline === 'subscript'}
            onChange={(e) =>
              patch(editor, { baseline: e.currentTarget.checked ? 'subscript' : null })
            }
          />
          Subscript
        </label>
      </fieldset>
    </>
  );
}

function BorderPage() {
  const editor = useEditor();
  const format = activeFormat(editor);
  const [style, setStyle] = useState<BorderStyle>('solid');
  const [color, setColor] = useState('#000000');
  return (
    <>
      <fieldset className="x-pane-field">
        <legend>Presets</legend>
        <div className="x-border-grid">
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
              ['diagonalUp', 'Diagonal Up', 'rotate-up'],
              ['diagonalDown', 'Diagonal Down', 'rotate-down'],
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
      </fieldset>
      <MenuButton
        label="Border Color"
        text
        icon="border-color"
        menuRole="dialog"
        menuClassName="x-color-menu"
        menu={() =>
          colorEntries({
            value: color,
            none: 'Automatic',
            onPick: (next) => setColor(next ?? '#000000'),
          })
        }
      />
      <fieldset className="x-pane-field">
        <legend>Border Style</legend>
        <div className="x-pane-buttons x-pane-border-styles">
          {LINE_STYLES.map(({ style: value, label }) => (
            <Button
              key={value}
              label={label}
              icon={<LineSample style={value} width={48} />}
              pressed={value === style}
              onClick={() => setStyle(value)}
            />
          ))}
        </div>
      </fieldset>
    </>
  );
}
