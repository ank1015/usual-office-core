import type {
  DocBorder,
  DocBorderSide,
  DocBorderStyle,
  DocMargins,
  DocPage,
} from '@usual-office/core';
import { useState } from 'react';

import { RibbonDialog, RibbonField } from '../editor/ribbon/controls.tsx';
import { inchText, type LayoutPageChanges, MARGIN_SIDES, marginsFit } from './pageSetup.ts';
import { MAX_MEASURE, measurePoints } from './measurements.ts';
import { POINTS_PER_INCH } from './pages.ts';

type DialogActions = {
  close: () => void;
  setPage: (settings: LayoutPageChanges) => boolean;
};

export function CustomMargins({ page, setPage, close }: DialogActions & { page: DocPage }) {
  const [draft, setDraft] = useState<Partial<Record<keyof DocMargins, string>>>({});
  function points(side: keyof DocMargins) {
    const text = draft[side];
    if (text === undefined) return page.margins[side];
    return text === '' ? NaN : Number(text) * POINTS_PER_INCH;
  }
  const margins = {
    top: points('top'),
    bottom: points('bottom'),
    left: points('left'),
    right: points('right'),
  };
  const fits = marginsFit(page, margins);
  return (
    <RibbonDialog
      title="Custom Margins"
      className="doc-layout-dialog"
      close={close}
      action="OK"
      disabled={!fits}
      submit={() => {
        if (setPage({ margins })) close();
      }}
    >
      {MARGIN_SIDES.map((side) => (
        <RibbonField key={side} label={side.slice(0, 1).toUpperCase() + side.slice(1)}>
          <input
            type="number"
            min="0"
            step="any"
            value={draft[side] ?? inchText(page.margins[side], 4)}
            onChange={(event) => {
              const value = event.currentTarget.value;
              setDraft((previous) => ({ ...previous, [side]: value }));
            }}
          />
          <span aria-hidden="true">in</span>
        </RibbonField>
      ))}
      {!fits && (
        <p role="alert">
          Enter nonnegative margins that leave at least 1 inch of space in both directions.
        </p>
      )}
    </RibbonDialog>
  );
}

export function PaperSize({ page, setPage, close }: DialogActions & { page: DocPage }) {
  const [width, setWidth] = useState(inchText(page.width, 4) + ' in');
  const [height, setHeight] = useState(inchText(page.height, 4) + ' in');
  const dimensions = {
    width: measurePoints(width, 'in') ?? 0,
    height: measurePoints(height, 'in') ?? 0,
  };
  // Leave an untouched field at its exact value, including imported dimensions rounded for display.
  if (width === inchText(page.width, 4) + ' in') dimensions.width = page.width;
  if (height === inchText(page.height, 4) + ' in') dimensions.height = page.height;
  const withinRange = [dimensions.width, dimensions.height].every(
    (value) => value >= POINTS_PER_INCH && value <= MAX_MEASURE,
  );
  const fits = withinRange && marginsFit(dimensions, page.margins);
  return (
    <RibbonDialog
      title="Paper Size"
      className="doc-layout-dialog"
      close={close}
      action="OK"
      disabled={!fits}
      submit={() => {
        if (setPage(dimensions)) close();
      }}
    >
      <RibbonField label="Width">
        <input value={width} onChange={(event) => setWidth(event.currentTarget.value)} />
      </RibbonField>
      <RibbonField label="Height">
        <input value={height} onChange={(event) => setHeight(event.currentTarget.value)} />
      </RibbonField>
      {!fits && (
        <p role="alert">
          Enter dimensions from 1 to 22 inches that leave at least 1 inch inside the margins.
        </p>
      )}
    </RibbonDialog>
  );
}

const BORDER_SETTINGS = ['None', 'Box', 'Shadow', '3-D', 'Custom'] as const;
type BorderSetting = (typeof BORDER_SETTINGS)[number];
const BORDER_SIDES: DocBorderSide[] = ['top', 'left', 'bottom', 'right'];
const BORDER_STYLES: { value: DocBorderStyle; label: string }[] = [
  { value: 'single', label: 'Single' },
  { value: 'double', label: 'Double' },
  { value: 'dashed', label: 'Dashed' },
  { value: 'dotted', label: 'Dotted' },
];

export function PageBorders({
  border,
  setPage,
  close,
}: DialogActions & { border: DocBorder | undefined }) {
  const [setting, setSetting] = useState<BorderSetting>(
    !border
      ? 'None'
      : border.effect === 'shadow'
        ? 'Shadow'
        : border.effect === 'threeD'
          ? '3-D'
          : border.sides
            ? 'Custom'
            : 'Box',
  );
  const [style, setStyle] = useState<DocBorderStyle>(border?.style ?? 'single');
  const [color, setColor] = useState(border?.color.toLowerCase() ?? '#000000');
  const [width, setWidth] = useState(String(border?.width ?? 0.5));
  const [sides, setSides] = useState(border?.sides ?? BORDER_SIDES);
  const [display, setDisplay] = useState<NonNullable<DocBorder['display']> | 'all'>(
    border?.display ?? 'all',
  );
  const [options, setOptions] = useState(false);
  const [fromText, setFromText] = useState(border?.fromText ?? false);
  const [draft, setDraft] = useState(() =>
    Object.fromEntries(
      BORDER_SIDES.map((side) => [side, String(border?.offsets?.[side] ?? border?.offset ?? 24)]),
    ),
  );
  const points = measurePoints(width, 'pt') ?? 0;
  const distance = (side: DocBorderSide) => measurePoints(draft[side] ?? '', 'pt') ?? NaN;
  const offsets = {
    top: distance('top'),
    left: distance('left'),
    bottom: distance('bottom'),
    right: distance('right'),
  };
  const enabled = setting !== 'None';
  const valid =
    points >= 0.25 &&
    points <= 12 &&
    Object.values(offsets).every((value) => value >= 0 && value <= 31) &&
    (setting !== 'Custom' || sides.length > 0);
  const activeSides = setting === 'Custom' ? sides : BORDER_SIDES;

  function toggleSide(side: DocBorderSide) {
    setSides(
      BORDER_SIDES.filter((candidate) =>
        candidate === side ? !sides.includes(side) : sides.includes(candidate),
      ),
    );
  }

  function submit() {
    const offset = offsets[activeSides[0] ?? 'top'];
    const nextBorder: DocBorder | null = enabled
      ? {
          style: setting === '3-D' ? 'single' : style,
          color,
          width: points,
          offset,
          ...(Object.values(offsets).some((value) => value !== offset) && { offsets }),
          ...(setting === 'Shadow' && { effect: 'shadow' }),
          ...(setting === '3-D' && { effect: 'threeD' }),
          ...(setting === 'Custom' && { sides }),
          ...(fromText && { fromText }),
          ...(display !== 'all' && { display }),
        }
      : null;
    if (setPage({ border: nextBorder })) close();
  }

  return (
    <RibbonDialog
      title="Page Borders"
      className="doc-layout-dialog doc-page-border-dialog"
      close={close}
      action="OK"
      disabled={enabled && !valid}
      submit={submit}
    >
      <fieldset className="doc-page-border-setting">
        <legend>Setting</legend>
        {BORDER_SETTINGS.map((name) => (
          <label key={name} className="x-check">
            <input
              type="radio"
              name="page-border"
              checked={setting === name}
              onChange={() => setSetting(name)}
            />
            {name}
          </label>
        ))}
      </fieldset>
      <div className="doc-page-border-fields">
        <div>
          <RibbonField label="Style">
            <select
              className="x-select"
              disabled={!enabled || setting === '3-D'}
              value={setting === '3-D' ? 'single' : style}
              onChange={(event) => setStyle(event.currentTarget.value as DocBorderStyle)}
            >
              {BORDER_STYLES.map(({ value, label }) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </RibbonField>
          <RibbonField label="Color">
            <input
              type="color"
              disabled={!enabled}
              value={color}
              onChange={(event) => setColor(event.currentTarget.value)}
            />
          </RibbonField>
          <RibbonField label="Width">
            <input
              type="number"
              disabled={!enabled}
              min={0.25}
              max={12}
              step="any"
              value={width}
              onChange={(event) => setWidth(event.currentTarget.value)}
            />
            <span aria-hidden="true">pt</span>
          </RibbonField>
        </div>
        <div className="doc-page-border-sample" aria-hidden="true">
          <div
            style={{
              borderColor: color,
              borderStyle: setting === '3-D' ? 'ridge' : style === 'single' ? 'solid' : style,
              borderWidth: (['top', 'right', 'bottom', 'left'] as const)
                .map((side) =>
                  enabled && activeSides.includes(side)
                    ? Math.min(8, Math.max(points, 1)) + 'px'
                    : '0',
                )
                .join(' '),
              boxShadow: setting === 'Shadow' ? '3px 3px 0 #0005' : undefined,
            }}
          />
        </div>
      </div>
      {setting === 'Custom' && (
        <fieldset className="doc-page-border-setting">
          <legend>Edges</legend>
          {MARGIN_SIDES.map((side) => (
            <label key={side} className="x-check">
              <input
                type="checkbox"
                checked={sides.includes(side)}
                onChange={() => toggleSide(side)}
              />
              {side[0]?.toUpperCase() + side.slice(1)}
            </label>
          ))}
        </fieldset>
      )}
      <RibbonField label="Apply to">
        <select
          className="x-select"
          value={display}
          disabled={!enabled}
          onChange={(event) => setDisplay(event.currentTarget.value as typeof display)}
        >
          <option value="all">Whole document</option>
          <option value="firstPage">First page only</option>
          <option value="notFirstPage">All except first page</option>
        </select>
      </RibbonField>
      <button
        type="button"
        className="x-btn"
        disabled={!enabled}
        aria-expanded={options}
        onClick={() => setOptions(!options)}
      >
        Options…
      </button>
      {enabled && options && (
        <fieldset className="doc-page-border-options">
          <legend>Border Options</legend>
          <RibbonField label="Measure from">
            <select
              className="x-select"
              value={fromText ? 'text' : 'edge'}
              onChange={(event) => setFromText(event.currentTarget.value === 'text')}
            >
              <option value="edge">Edge of page</option>
              <option value="text">Text</option>
            </select>
          </RibbonField>
          {MARGIN_SIDES.map((side) => (
            <RibbonField key={side} label={side[0]?.toUpperCase() + side.slice(1) + ' margin'}>
              <input
                type="number"
                min={0}
                max={31}
                step="any"
                value={draft[side]}
                onChange={(event) => {
                  const value = event.currentTarget.value;
                  setDraft((old) => ({ ...old, [side]: value }));
                }}
              />
              <span aria-hidden="true">pt</span>
            </RibbonField>
          ))}
        </fieldset>
      )}
      {enabled && !valid && (
        <p role="alert">
          Select an edge and enter a width from 0.25 to 12 pt and margins from 0 to 31 pt.
        </p>
      )}
    </RibbonDialog>
  );
}
