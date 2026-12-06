// Split Text to Columns, as Excel's Convert Text to Columns: the data delimited (Tab,
// Semicolon, Comma, Space, Other; consecutive delimiters as one; a text qualifier) or in fixed
// widths (where each column ends); where the result goes; and each column's format (General,
// Text, Date in an order, or not imported), chosen by clicking the column in the preview.
// Excel asks before replacing data already there.

import {
  type DateOrder,
  type Range,
  type SplitColumnFormat,
  type SplitDelimiter,
  type SplitOptions,
  type SplitQualifier,
  fromA1,
  toA1,
} from '@usual-office/core/sheets';
import { useState } from 'react';

import { type Editor, useEditor } from '../../editor.tsx';
import { openPane, RibbonDialog } from '../controls.tsx';
import { Select } from '../Select.tsx';

export function openTextToColumns() {
  openPane({
    id: 'split-text',
    title: 'Split Text to Columns',
    render: (close) => <SplitSelection close={close} />,
  });
}

function SplitSelection({ close }: { close: () => void }) {
  const editor = useEditor();
  const range = editor.selection.last;
  return (
    <TextToColumns
      key={editor.sheet + JSON.stringify(range)}
      range={range}
      delimiter={detectDelimiter(editor, range)}
      close={close}
    />
  );
}

const DELIMITERS: [Exclude<SplitDelimiter['type'], 'custom'>, string][] = [
  ['tab', 'Tab'],
  ['semicolon', 'Semicolon'],
  ['comma', 'Comma'],
  ['space', 'Space'],
];

/** Prefer a consistently used separator in a sample; quoted text is a single field. */
function detectDelimiter(editor: Editor, range: Range) {
  const rows = editor.view.cells
    .filter(
      ({ row, col, value }) =>
        row >= range.startRow &&
        row <= range.endRow &&
        col === range.startCol &&
        value.type === 'text',
    )
    .slice(0, 40)
    .map(({ value }) =>
      value.type === 'text' ? value.value.replace(/"(?:""|[^"])*"/g, '').trim() : '',
    )
    .filter(Boolean);
  const candidates = [
    ['tab', '\t'],
    ['semicolon', ';'],
    ['comma', ','],
    ['space', ' '],
  ] as const;
  const ranked = candidates.map(([type, separator]) => {
    const counts = new Map<number, number>();
    for (const row of rows) {
      const count = row.split(separator).length - 1;
      if (count > 0) counts.set(count, (counts.get(count) ?? 0) + 1);
    }
    return { type, matches: Math.max(0, ...counts.values()) };
  });
  const explicit = ranked
    .filter(({ type, matches }) => type !== 'space' && matches > 0)
    .toSorted((a, b) => b.matches - a.matches);
  return explicit[0]?.type ?? (ranked.at(-1)?.matches ? 'space' : 'tab');
}

const ORDERS: DateOrder[] = ['mdy', 'dmy', 'ymd', 'myd', 'dym', 'ydm'];

function formatName(format: SplitColumnFormat): string {
  switch (format.type) {
    case 'general':
      return 'General';
    case 'text':
      return 'Text';
    case 'date':
      return format.order.toUpperCase();
    case 'skip':
      return 'Skip column';
  }
}

function TextToColumns({
  range,
  delimiter,
  close,
}: {
  range: Range;
  delimiter: string;
  close: () => void;
}) {
  const editor = useEditor();
  const [kind, setKind] = useState<'delimited' | 'fixed'>('delimited');
  const [chosen, setChosen] = useState<Set<string>>(() => new Set([delimiter]));
  const [advanced, setAdvanced] = useState(false);
  const [other, setOther] = useState('');
  const [consecutive, setConsecutive] = useState(false);
  const [qualifier, setQualifier] = useState<SplitQualifier>('doubleQuote');
  const [breaks, setBreaks] = useState('');
  const [destination, setDestination] = useState(toA1(range.startRow, range.startCol));
  const [formats, setFormats] = useState<SplitColumnFormat[]>([]);
  const [column, setColumn] = useState(0);
  const [order, setOrder] = useState<DateOrder>('mdy');
  const [confirm, setConfirm] = useState(false);

  const delimiters: SplitDelimiter[] =
    kind === 'fixed'
      ? []
      : [
          ...DELIMITERS.filter(([type]) => chosen.has(type)).map(([type]) => ({ type })),
          ...(chosen.has('other') && other !== ''
            ? [{ type: 'custom' as const, text: other }]
            : []),
        ];
  const widths = breaks
    .split(/[\s,]+/)
    .filter((t) => t !== '')
    .map(Number);
  const badWidths = kind === 'fixed' && widths.some((w) => !Number.isInteger(w) || w <= 0);
  let at;
  try {
    at = fromA1(destination.trim().replaceAll('$', ''));
  } catch {
    at = undefined;
  }
  const base: SplitOptions = {
    ...(kind === 'fixed' ? { fixedWidths: widths.toSorted((a, b) => a - b) } : {}),
    consecutiveAsOne: consecutive,
    qualifier,
    ...(at === undefined ? {} : { destination: at }),
  };
  const options: SplitOptions = { ...base, columns: formats };
  const read = (with_: SplitOptions) => {
    try {
      return { value: editor.workbook.splitTextPreview(editor.sheet, range, delimiters, with_) };
    } catch (error) {
      return { error: error instanceof Error ? error.message : String(error) };
    }
  };
  const nothing = kind === 'delimited' && delimiters.length === 0;
  // The preview shows every column, skipped ones too, as Excel's does.
  const shown = nothing || badWidths ? undefined : read(base);
  const result = nothing || badWidths ? undefined : read(options);
  const origin = at ?? { row: range.startRow, col: range.startCol };
  const grid = new Map<number, string[]>();
  let columns = 0;
  for (const write of shown?.value?.writes ?? []) {
    const row = grid.get(write.at.row) ?? [];
    const index = write.at.col - origin.col;
    row[index] = write.text;
    columns = Math.max(columns, index + 1);
    grid.set(write.at.row, row);
  }
  const rows = [...grid].slice(0, 20);
  const formatAt = (i: number): SplitColumnFormat => formats[i] ?? { type: 'general' };
  const setFormat = (format: SplitColumnFormat) => {
    const next = Array.from({ length: Math.max(formats.length, column + 1) }, (_, i) =>
      formatAt(i),
    );
    next[column] = format;
    setFormats(next);
  };
  const current = formatAt(column);

  function split(overwrite: boolean) {
    const conflict = result?.value?.conflict;
    if (conflict != null && !overwrite) {
      setConfirm(true);
      return;
    }
    const applied = editor.apply({
      type: 'splitTextToColumns',
      sheet: editor.sheet,
      range,
      delimiters,
      overwrite,
      options,
    });
    if (applied) {
      const writes = result?.value?.writes ?? [];
      const last = writes.reduce(
        (area, { at }) => ({
          ...area,
          endRow: Math.max(area.endRow, at.row),
          endCol: Math.max(area.endCol, at.col),
        }),
        { startRow: origin.row, endRow: origin.row, startCol: origin.col, endCol: origin.col },
      );
      editor.setSelection({ active: origin, prior: [], last });
      close();
      editor.focusGrid();
    }
  }

  if (confirm)
    return (
      <RibbonDialog
        title="Split Text to Columns"
        close={() => setConfirm(false)}
        action="OK"
        submit={() => split(true)}
        className="x-message"
      >
        <p className="x-message-text">{"There's already data here. Do you want to replace it?"}</p>
      </RibbonDialog>
    );

  function toggle(type: string) {
    const next = new Set(chosen);
    if (next.has(type)) next.delete(type);
    else next.add(type);
    setChosen(next);
  }

  return (
    <div className="x-split-pane">
      {kind === 'delimited' && (
        <fieldset className="x-delimiter-buttons">
          <legend>Select Delimiters</legend>
          {[...DELIMITERS, ['other', 'Custom'] as const].map(([type, label]) => (
            <button
              type="button"
              key={type}
              aria-pressed={chosen.has(type)}
              onClick={() => toggle(type)}
            >
              {label}
            </button>
          ))}
          <label>
            Custom Value
            <input
              value={other}
              onChange={(e) => {
                setOther(e.currentTarget.value);
                if (e.currentTarget.value) setChosen(new Set([...chosen, 'other']));
              }}
            />
          </label>
        </fieldset>
      )}
      <section className="x-split-preview" aria-label="Preview">
        <span className="x-split-preview-title">Preview</span>
        {rows.length === 0 ? (
          <p className="x-hint">No fields to split.</p>
        ) : (
          <table>
            {advanced && (
              <thead>
                <tr>
                  <th scope="col">Row</th>
                  {Array.from({ length: columns }, (_, i) => (
                    <th
                      key={i}
                      aria-selected={i === column}
                      onClick={() => setColumn(i)}
                      data-skip={formatAt(i).type === 'skip' || undefined}
                    >
                      {formatName(formatAt(i))}
                    </th>
                  ))}
                </tr>
              </thead>
            )}
            <tbody>
              {rows.map(([row, cells]) => (
                <tr key={row}>
                  <th scope="row">{row + 1}</th>
                  {Array.from({ length: columns }, (_, i) => (
                    <td
                      key={i}
                      aria-selected={i === column}
                      data-skip={formatAt(i).type === 'skip' || undefined}
                      onClick={() => setColumn(i)}
                    >
                      {cells[i] ?? ''}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
      <details open={advanced} onToggle={(e) => setAdvanced(e.currentTarget.open)}>
        <summary>Advanced options</summary>
        <fieldset className="x-radios">
          <legend>Original data type</legend>
          <label className="x-check">
            <input
              type="radio"
              name="split-kind"
              checked={kind === 'delimited'}
              onChange={() => setKind('delimited')}
            />
            Delimited
          </label>
          <label className="x-check">
            <input
              type="radio"
              name="split-kind"
              checked={kind === 'fixed'}
              onChange={() => setKind('fixed')}
            />
            Fixed width
          </label>
        </fieldset>
        {kind === 'delimited' ? (
          <div className="x-split-row">
            <label className="x-check">
              <input
                type="checkbox"
                checked={consecutive}
                onChange={(e) => setConsecutive(e.currentTarget.checked)}
              />
              Treat consecutive delimiters as one
            </label>
            <label className="x-field x-inline">
              <span>Text qualifier</span>
              <Select
                value={qualifier}
                onChange={(e) => setQualifier(e.currentTarget.value as SplitQualifier)}
              >
                <option value="doubleQuote">&quot;</option>
                <option value="singleQuote">&apos;</option>
                <option value="none">{'{none}'}</option>
              </Select>
            </label>
          </div>
        ) : (
          <label className="x-field">
            <span>Column breaks (characters from the start)</span>
            <input
              placeholder="5, 10"
              aria-invalid={badWidths || undefined}
              value={breaks}
              onChange={(e) => setBreaks(e.currentTarget.value)}
            />
          </label>
        )}
        <label className="x-field">
          <span>Destination</span>
          <input
            aria-invalid={at === undefined || undefined}
            value={destination}
            onChange={(e) => setDestination(e.currentTarget.value)}
          />
        </label>
        {columns > 0 ? (
          <fieldset className="x-radios x-split-format">
            <legend>{`Column data format (column ${column + 1})`}</legend>
            <label className="x-check">
              <input
                type="radio"
                name="split-format"
                checked={current.type === 'general'}
                onChange={() => setFormat({ type: 'general' })}
              />
              General
            </label>
            <label className="x-check">
              <input
                type="radio"
                name="split-format"
                checked={current.type === 'text'}
                onChange={() => setFormat({ type: 'text' })}
              />
              Text
            </label>
            <span className="x-split-date">
              <label className="x-check">
                <input
                  type="radio"
                  name="split-format"
                  checked={current.type === 'date'}
                  onChange={() => setFormat({ type: 'date', order })}
                />
                Date
              </label>
              <Select
                aria-label="Date order"
                value={current.type === 'date' ? current.order : order}
                onChange={(e) => {
                  const next = e.currentTarget.value as DateOrder;
                  setOrder(next);
                  if (current.type === 'date') setFormat({ type: 'date', order: next });
                }}
              >
                {ORDERS.map((o) => (
                  <option key={o} value={o}>
                    {o.toUpperCase()}
                  </option>
                ))}
              </Select>
            </span>
            <label className="x-check">
              <input
                type="radio"
                name="split-format"
                checked={current.type === 'skip'}
                onChange={() => setFormat({ type: 'skip' })}
              />
              Do not import column (skip)
            </label>
          </fieldset>
        ) : null}
      </details>
      <button
        type="button"
        className="x-split-apply"
        onClick={() => split(false)}
        disabled={!result?.value?.writes.length}
      >
        Apply
      </button>
      {result?.error === undefined ? null : (
        <p className="ribbon-error" role="alert">
          {result.error}
        </p>
      )}
    </div>
  );
}
