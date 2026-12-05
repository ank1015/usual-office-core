// Format Cells, as Excel for the web has it (50): a task pane of cards, Number, Alignment, Font
// and Border, each opening its page. What is changed there applies at once to the selection.

import {
  type BorderPatch,
  type BorderStyle,
  type CellFormat,
  type FormatPatch,
  formatNumber,
  isValidNumberFormat,
  type NumberFormat,
  numberFormatPattern,
} from '@usual-office/core/sheets';
import { useState } from 'react';

import { protectedSheet } from '../../protection/policy.ts';
import { DEFAULT_FONT_SIZE } from '../../cellStyle.ts';
import { type Editor, useEditor } from '../../editor.tsx';
import { openPane } from '../controls.tsx';
import { Icon } from '../Icon.tsx';
import { activeCell, activeFormat, NUMBER_FORMATS, numberFormatName, parseSize } from './format.ts';
import { OFFICE_FONTS } from './fonts.tsx';
import { Select } from '../Select.tsx';

export type FormatPage = 'number' | 'alignment' | 'font' | 'border' | 'protection';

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
  {
    page: 'protection',
    title: 'Protection',
    text: 'Lock cells and hide formulas',
    icon: 'protection:lock',
  },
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
      {page === 'protection' && <ProtectionPage />}
    </div>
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
      <label className="x-pane-field">
        Text control
        <Select
          aria-label="Text control"
          value={format.wrap ?? 'overflow'}
          onChange={(e) => {
            const v = e.currentTarget.value as NonNullable<CellFormat['wrap']>;
            patch(editor, { wrap: v === 'overflow' ? null : v });
          }}
        >
          <option value="overflow">Overflow</option>
          <option value="wrap">Wrap text</option>
          <option value="clip">Clip</option>
        </Select>
      </label>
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
          aria-label="Custom angle"
          type="number"
          min={-90}
          max={90}
          step={5}
          value={angle ?? String(typeof rotation === 'number' ? rotation : 0)}
          onChange={(e) => setAngle(e.currentTarget.value)}
          onBlur={() => setAngle(undefined)}
          onKeyDown={(e) => {
            if (e.key !== 'Enter') return;
            e.preventDefault();
            const text = e.currentTarget.value;
            const degrees = Number(text);
            if (text.trim() === '' || !Number.isFinite(degrees)) return;
            setAngle(undefined);
            const clamped = Math.max(-90, Math.min(90, Math.round(degrees)));
            patch(editor, { rotation: clamped === 0 ? null : clamped });
          }}
        />
      </label>
    </>
  );
}

function FontPage() {
  const editor = useEditor();
  const format = activeFormat(editor);
  const [size, setSize] = useState<string>();
  const style =
    `${format.bold ? 'Bold' : ''}${format.bold && format.italic ? ' ' : ''}${format.italic ? 'Italic' : ''}` ||
    'Regular';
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
      <label className="x-pane-field">
        Font style
        <Select
          aria-label="Font style"
          value={style}
          onChange={(e) => {
            const v = e.currentTarget.value;
            patch(editor, {
              bold: v.includes('Bold') ? true : null,
              italic: v.includes('Italic') ? true : null,
            });
          }}
        >
          <option>Regular</option>
          <option>Italic</option>
          <option>Bold</option>
          <option>Bold Italic</option>
        </Select>
      </label>
      <label className="x-pane-field">
        Size
        <input
          aria-label="Size"
          inputMode="decimal"
          value={size ?? String(format.fontSize ?? DEFAULT_FONT_SIZE)}
          onChange={(e) => setSize(e.currentTarget.value)}
          onBlur={() => {
            const typed = size === undefined ? undefined : parseSize(size);
            setSize(undefined);
            if (typed !== undefined) patch(editor, { fontSize: typed });
          }}
        />
      </label>
      <label className="x-pane-field">
        Underline
        <Select
          aria-label="Underline"
          value={format.doubleUnderline ? 'double' : format.underline ? 'single' : 'none'}
          onChange={(e) => {
            const v = e.currentTarget.value;
            patch(editor, {
              underline: v === 'single' ? true : null,
              doubleUnderline: v === 'double' ? true : null,
            });
          }}
        >
          <option value="none">None</option>
          <option value="single">Single</option>
          <option value="double">Double</option>
        </Select>
      </label>
      <label className="x-pane-field">
        Color
        <input
          aria-label="Color"
          type="color"
          value={format.textColor ?? '#000000'}
          onChange={(e) => patch(editor, { textColor: e.currentTarget.value })}
        />
      </label>
      <fieldset className="x-pane-field">
        <legend>Effects</legend>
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

const LINES: [BorderStyle, string][] = [
  ['solid', 'Thin'],
  ['solidMedium', 'Medium'],
  ['solidThick', 'Thick'],
  ['dashed', 'Dashed'],
  ['dotted', 'Dotted'],
  ['double', 'Double'],
];

const SIDES: [keyof BorderPatch, string][] = [
  ['top', 'Top'],
  ['bottom', 'Bottom'],
  ['left', 'Left'],
  ['right', 'Right'],
  ['innerHorizontal', 'Inside horizontal'],
  ['innerVertical', 'Inside vertical'],
];

function BorderPage() {
  const editor = useEditor();
  const [style, setStyle] = useState<BorderStyle>('solid');
  const [color, setColor] = useState('#000000');
  const set = (sides: (keyof BorderPatch)[], on: boolean) =>
    editor.apply(
      editor.ranges.map((range) => ({
        type: 'setBorders',
        sheet: editor.sheet,
        range,
        borders: Object.fromEntries(sides.map((s) => [s, on ? { style, color } : null])),
      })),
    );
  return (
    <>
      <div className="x-pane-field">
        Presets
        <div className="x-pane-buttons">
          <button
            type="button"
            onClick={() =>
              set(
                SIDES.map(([s]) => s),
                false,
              )
            }
          >
            None
          </button>
          <button type="button" onClick={() => set(['top', 'bottom', 'left', 'right'], true)}>
            Outline
          </button>
          <button type="button" onClick={() => set(['innerHorizontal', 'innerVertical'], true)}>
            Inside
          </button>
        </div>
      </div>
      <label className="x-pane-field">
        Line style
        <Select
          aria-label="Line style"
          value={style}
          onChange={(e) => setStyle(e.currentTarget.value as BorderStyle)}
        >
          {LINES.map(([s, name]) => (
            <option key={s} value={s}>
              {name}
            </option>
          ))}
        </Select>
      </label>
      <label className="x-pane-field">
        Color
        <input
          aria-label="Color"
          type="color"
          value={color}
          onChange={(e) => setColor(e.currentTarget.value)}
        />
      </label>
      <div className="x-pane-field">
        Border
        <div className="x-pane-buttons">
          {SIDES.map(([side, name]) => (
            <button key={side} type="button" onClick={() => set([side], true)}>
              {name}
            </button>
          ))}
        </div>
      </div>
    </>
  );
}
