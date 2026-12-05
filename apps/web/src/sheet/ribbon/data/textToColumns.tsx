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
import { openDialog, RibbonDialog } from '../controls.tsx';
import { Select } from '../Select.tsx';

export function openTextToColumns(editor: Editor) {
  const range = editor.selection.last;
  const delimiter = detectDelimiter(editor, range);
  openDialog((close) => <TextToColumnsDialog range={range} delimiter={delimiter} close={close} />);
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

function TextToColumnsDialog({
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

  return (
    <RibbonDialog
      title="Split Text to Columns"
      close={close}
      action="Apply"
      submit={() => split(false)}
      disabled={result?.value === undefined || result.value.writes.length === 0}
      className="x-split-dialog"
    >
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
        <>
          <fieldset className="x-split-delimiters">
            <legend>Delimiters</legend>
            {DELIMITERS.map(([type, label]) => (
              <label key={type} className="x-check">
                <input
                  type="checkbox"
                  checked={chosen.has(type)}
                  onChange={(e) => {
                    const next = new Set(chosen);
                    if (e.currentTarget.checked) next.add(type);
                    else next.delete(type);
                    setChosen(next);
                  }}
                />
                {label}
              </label>
            ))}
            <span className="x-split-other">
              <label className="x-check">
                <input
                  type="checkbox"
                  checked={chosen.has('other')}
                  onChange={(e) => {
                    const next = new Set(chosen);
                    if (e.currentTarget.checked) next.add('other');
                    else next.delete('other');
                    setChosen(next);
                  }}
                />
                Other
              </label>
              <input
                aria-label="Other delimiter"
                maxLength={32}
                value={other}
                onChange={(e) => {
                  setOther(e.currentTarget.value);
                  if (e.currentTarget.value !== '') setChosen(new Set([...chosen, 'other']));
                }}
              />
            </span>
          </fieldset>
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
        </>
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
      <section className="x-split-preview" aria-label="Preview">
        <span className="x-split-preview-title">Data preview</span>
        {rows.length === 0 ? (
          <p className="x-hint">No fields to split.</p>
        ) : (
          <table>
            <thead>
              <tr>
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
            <tbody>
              {rows.map(([row, cells]) => (
                <tr key={row}>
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
      {result?.error === undefined ? null : (
        <p className="ribbon-error" role="alert">
          {result.error}
        </p>
      )}
    </RibbonDialog>
  );
}
