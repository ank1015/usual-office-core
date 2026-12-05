// Format Cells, as Excel for the web has it (50): a task pane of cards, Number, Alignment, Font
// and Border, each opening its page. What is changed there applies at once to the selection.

import { type BorderStyle, type CellFormat, type FormatPatch } from '@usual-office/core/sheets';
import { useState } from 'react';

import { protectedSheet } from '../../protection/policy.ts';
import { BORDER_TOOLS, chooseBorderTool, useBorderDrawing } from '../../borders/drawing.ts';
import { DEFAULT_FONT_SIZE } from '../../cellStyle.ts';
import { type Editor, useEditor } from '../../editor.tsx';
import { Button, ComboBox, MenuButton, openPane } from '../controls.tsx';
import { Icon } from '../Icon.tsx';
import { activeFormat, parseSize, SIZES, stepSize } from './format.ts';
import { colorEntries } from './colors.tsx';
import { mergeEntries } from './merge.tsx';
import { applyBorders, BORDER_PRESETS, LINE_STYLES, LineSample } from './menus.tsx';
import { NumberPage } from './NumberPage.tsx';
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
    heading: 'All formatting options',
    back: page === undefined ? undefined : () => openFormatCells(),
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
  if (initial === undefined)
    return (
      <div className="x-pane-cards">
        <p className="x-pane-caption">Formatting Options</p>
        {CARDS.map((card) => (
          <button
            key={card.page}
            type="button"
            className="x-pane-card"
            aria-label={card.title}
            onClick={() => openFormatCells(card.page)}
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
  return (
    <div className="x-pane-page">
      <div className="x-format-tabs" role="tablist" aria-label="Formatting sections">
        {CARDS.map((card, i) => (
          <button
            key={card.page}
            id={`format-tab-${card.page}`}
            type="button"
            role="tab"
            aria-selected={page === card.page}
            aria-controls="format-section"
            tabIndex={page === card.page ? 0 : -1}
            onClick={() => setPage(card.page)}
            onKeyDown={(e) => {
              const offset = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
              if (!offset) return;
              e.preventDefault();
              const next = CARDS[(i + offset + CARDS.length) % CARDS.length];
              if (!next) return;
              setPage(next.page);
              e.currentTarget.parentElement
                ?.querySelector<HTMLElement>(`#format-tab-${next.page}`)
                ?.focus();
            }}
          >
            {card.title}
          </button>
        ))}
      </div>
      <div
        className="x-pane-page"
        role="tabpanel"
        id="format-section"
        aria-labelledby={`format-tab-${page}`}
      >
        {page === 'number' ? <NumberPage /> : null}
        {page === 'alignment' ? <AlignmentPage /> : null}
        {page === 'font' ? <FontPage /> : null}
        {page === 'protection' && <ProtectionPage />}
        {page === 'border' ? <BorderPage /> : null}
      </div>
    </div>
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

