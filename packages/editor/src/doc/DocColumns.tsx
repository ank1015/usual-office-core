import { useState } from 'react';
import type { DocColumns, DocPage } from '@usual-office/core/docs';
import { MenuButton, RibbonDialog, RibbonField } from '../editor/ribbon/controls.tsx';
import { openDialog } from '../editor/ribbon/hosts.tsx';
import { inchText, sameColumns, type LayoutPageChanges } from './pageSetup.ts';
import { oneColumn, textColumns } from './columns.ts';

type Setup = { page: DocPage; setPage: (settings: LayoutPageChanges) => boolean };

export function ColumnsMenu({ page, setPage, disabled }: Setup & { disabled: boolean }) {
  const available = page.width - page.margins.left - page.margins.right - 36;
  const narrow = available / 3;
  const presets: [string, DocColumns | null][] = [
    ['One', null],
    ['Two', { count: 2, spacing: 36 }],
    ['Three', { count: 3, spacing: 36 }],
    ['Left', { count: 2, spacing: 36, widths: [narrow, available - narrow] }],
    ['Right', { count: 2, spacing: 36, widths: [available - narrow, narrow] }],
  ];
  return (
    <MenuButton
      label="Columns"
      icon="layout:columns"
      text
      disabled={disabled}
      menu={() => [
        ...presets.map(([label, columns]) => ({
          label,
          icon: (
            <span className={'doc-column-preview preview-' + label.toLowerCase()}>
              {Array.from({ length: columns?.count ?? 1 }, (_, i) => (
                <i key={i} />
              ))}
            </span>
          ),
          preview:
            label === 'Left' || label === 'Right'
              ? 'Narrow ' + label.toLowerCase() + ' column'
              : label === 'One'
                ? 'Single column'
                : label + ' equal columns',
          checked: sameColumns(page.columns, columns),
          run: () => setPage({ columns }),
        })),
        { type: 'divider' },
        {
          label: 'More Columns…',
          icon: 'layout:columns',
          run: () =>
            openDialog((close) => <ColumnsDialog page={page} setPage={setPage} close={close} />),
        },
      ]}
    />
  );
}

function ColumnsDialog({ page, setPage, close }: Setup & { close: () => void }) {
  const initial = page.columns ?? oneColumn;
  const [countText, setCount] = useState(String(initial.count));
  const [spaceText, setSpace] = useState(inchText(initial.spacing, 6));
  const [equal, setEqual] = useState(!initial.widths);
  const [line, setLine] = useState(Boolean(initial.line));
  const [draft, setDraft] = useState<string[]>(textColumns(page).map((c) => inchText(c.width, 6)));
  const [gapDraft, setGaps] = useState<string[]>(initial.gaps?.map((g) => inchText(g, 6)) ?? []);
  const count = Number(countText);
  const spacing = Number(spaceText) * 72;
  const validCount = Number.isInteger(count) && count >= 1 && count <= 45;
  const gaps = Array.from({ length: validCount ? count - 1 : 0 }, (_, i) =>
    !equal && gapDraft[i] !== undefined
      ? gapDraft[i] === ''
        ? NaN
        : Number(gapDraft[i]) * 72
      : spacing,
  );
  const available =
    page.width - page.margins.left - page.margins.right - gaps.reduce((sum, g) => sum + g, 0);
  const equalWidth = available / count;
  const widths = Array.from({ length: validCount ? count : 0 }, (_, i) =>
    equal ? equalWidth : Number(draft[i] ?? inchText(equalWidth, 6)) * 72,
  );
  // Word gives the final column the remaining width after the other columns and gutters.
  if (widths.length && !equal)
    widths[widths.length - 1] = available - widths.slice(0, -1).reduce((a, b) => a + b, 0);
  const valid =
    validCount &&
    spaceText !== '' &&
    spacing >= 0 &&
    gaps.every((g) => g >= 0) &&
    widths.every((w) => w > 0);
  return (
    <RibbonDialog
      title="Columns"
      className="doc-layout-dialog doc-columns-dialog"
      action="OK"
      disabled={!valid}
      close={close}
      submit={() => {
        const columns = {
          count,
          spacing,
          ...(!equal && { widths }),
          ...(gaps.some((g) => g !== spacing) && { gaps }),
          ...(line && { line }),
        };
        if (setPage({ columns: count === 1 ? null : columns })) close();
      }}
    >
      <RibbonField label="Number of columns">
        <input
          type="number"
          min="1"
          max="45"
          value={countText}
          onChange={(e) => {
            setCount(e.target.value);
            setDraft([]);
            setGaps([]);
          }}
        />
      </RibbonField>
      <label className="x-check">
        <input type="checkbox" checked={equal} onChange={(e) => setEqual(e.target.checked)} />
        Equal column width
      </label>
      <RibbonField label="Spacing">
        <input
          type="number"
          min="0"
          step="any"
          value={spaceText}
          onChange={(e) => {
            setSpace(e.target.value);
            setGaps([]);
          }}
        />{' '}
        in
      </RibbonField>
      {widths.map((w, i) => (
        <RibbonField key={i} label={'Width ' + (i + 1)}>
          <input
            type="number"
            min="0"
            step="any"
            disabled={equal || i === count - 1}
            value={
              equal || i === count - 1 ? inchText(w, 6) : (draft[i] ?? inchText(equalWidth, 6))
            }
            onChange={(e) => {
              const next = draft.slice();
              next[i] = e.target.value;
              setDraft(next);
            }}
          />{' '}
          in
        </RibbonField>
      ))}
      {!equal &&
        count > 2 &&
        gaps.map((g, i) => (
          <RibbonField key={i} label={'Spacing after ' + (i + 1)}>
            <input
              type="number"
              min="0"
              step="any"
              value={gapDraft[i] ?? inchText(g, 6)}
              onChange={(e) => {
                const next = gapDraft.slice();
                next[i] = e.target.value;
                setGaps(next);
              }}
            />{' '}
            in
          </RibbonField>
        ))}
      <label className="x-check">
        <input type="checkbox" checked={line} onChange={(e) => setLine(e.target.checked)} />
        Line between
      </label>
      {!valid && <p role="alert">Use 1 to 45 columns and leave room for text in every column.</p>}
    </RibbonDialog>
  );
}
