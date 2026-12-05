import type { DocBorder, DocBorderStyle, DocMargins, DocPage } from '@usual-office/core';
import { useState } from 'react';

import { RibbonDialog, RibbonField } from '../editor/ribbon/controls.tsx';
import { inchText, type LayoutPageChanges, MARGIN_SIDES, marginsFit } from './pageSetup.ts';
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
  const [box, setBox] = useState(border !== undefined);
  const [style, setStyle] = useState<DocBorderStyle>(border?.style ?? 'single');
  const [color, setColor] = useState(border?.color.toLowerCase() ?? '#000000');
  const [width, setWidth] = useState(String(border?.width ?? 0.5));
  const points = Number(width);

  return (
    <RibbonDialog
      title="Page Borders"
      className="doc-layout-dialog"
      close={close}
      action="OK"
      disabled={box && (!Number.isFinite(points) || points <= 0)}
      submit={() => {
        if (
          setPage({
            border: box ? { style, color, width: points, offset: border?.offset ?? 24 } : null,
          })
        )
          close();
      }}
    >
      <fieldset className="doc-page-border-setting">
        <legend>Setting</legend>
        <label className="x-check">
          <input type="radio" name="page-border" checked={!box} onChange={() => setBox(false)} />
          None
        </label>
        <label className="x-check">
          <input type="radio" name="page-border" checked={box} onChange={() => setBox(true)} />
          Box
        </label>
      </fieldset>
      <RibbonField label="Style">
        <select
          className="x-select"
          disabled={!box}
          value={style}
          onChange={(event) => {
            const chosen = BORDER_STYLES.find(({ value }) => value === event.currentTarget.value);
            if (chosen !== undefined) setStyle(chosen.value);
          }}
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
          disabled={!box}
          value={color}
          onChange={(event) => setColor(event.currentTarget.value)}
        />
      </RibbonField>
      <RibbonField label="Width">
        <input
          type="number"
          disabled={!box}
          min="0"
          step="any"
          value={width}
          onChange={(event) => setWidth(event.currentTarget.value)}
        />
        <span aria-hidden="true">pt</span>
      </RibbonField>
    </RibbonDialog>
  );
}
