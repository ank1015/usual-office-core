import {
  formatNumber,
  isValidNumberFormat,
  type NumberFormat,
  numberFormatPattern,
} from '@usual-office/core/sheets';
import { useState } from 'react';

import { type Editor, useEditor } from '../../editor.tsx';
import { Select } from '../Select.tsx';
import { activeCell, activeFormat, NUMBER_FORMATS } from './format.ts';
import {
  BUILTIN_CODES,
  CATEGORIES,
  categoryOf,
  type Category,
  decimalCategory,
  decimalFormat,
  decimalOptions,
  defaultCategory,
  LOCALES,
  type Locale,
  localeOf,
  SYMBOLS,
  typeChoices,
  typeFormat,
} from './numberOptions.ts';

import { usePreferences } from '../../../host.tsx';
import { readPreference, writePreference, type Preferences } from '../../../preferences.ts';
const categoryIcons: Record<string, string> = {
  ...Object.fromEntries(NUMBER_FORMATS.map(({ name, icon }) => [name, icon])),
  Date: 'nf-short-date',
  Special: 'nf-number',
  Custom: 'format-cells-pane',
};

const SAMPLE = 1235.98;
// The custom codes made for a workbook: among the host's preferences, by workbook.
const CODES_KEY = 'sheet-number-format-codes';

function readCodes(preferences: Preferences, storageKey: string): string[] {
  const codes = readPreference<unknown>(preferences, storageKey, []);
  return Array.isArray(codes)
    ? codes.filter((code): code is string => typeof code === 'string')
    : [];
}

function initialCode(format: NumberFormat | undefined) {
  return (format && numberFormatPattern(format)) ?? 'General';
}

export function NumberPage() {
  const editor = useEditor();
  const storageKey = `${CODES_KEY}:${editor.workbookId ?? ''}`;
  return <NumberPageForBook key={storageKey} editor={editor} storageKey={storageKey} />;
}

function NumberPageForBook({ editor, storageKey }: { editor: Editor; storageKey: string }) {
  const format = activeFormat(editor).numberFormat;
  const value = activeCell(editor)?.value;
  const { row, col } = editor.selection.active;
  const preferences = usePreferences();
  const [codes, setCodes] = useState(() => readCodes(preferences, storageKey));
  const apply = (numberFormat: NumberFormat | null) =>
    editor.apply(
      editor.ranges.map((range) => ({
        type: 'setFormat',
        sheet: editor.sheet,
        range,
        format: { numberFormat },
      })),
    );

  function remember(next: string[]) {
    setCodes(next);
    writePreference(preferences, storageKey, next);
  }

  return (
    <NumberOptions
      key={JSON.stringify([editor.sheet, row, col, editor.ranges])}
      format={format}
      sample={value?.type === 'number' ? value.value : SAMPLE}
      apply={apply}
      codes={codes}
      remember={remember}
    />
  );
}

type OptionsProps = {
  format: NumberFormat | undefined;
  sample: number;
  apply: (format: NumberFormat | null) => boolean;
  codes: string[];
  remember: (codes: string[]) => void;
};

function NumberOptions({ format, sample, apply, codes, remember }: OptionsProps) {
  const current = initialCode(format);
  const source = JSON.stringify(format);
  const [customSource, setCustomSource] = useState<string | null>();
  const [input, setInput] = useState<{ source: string | undefined; text: string }>();
  const draft = input && input.source === source ? input.text : current;
  const setDraft = (text: string) => setInput({ source, text });
  const category =
    customSource !== undefined && customSource === (source ?? null) ? 'Custom' : categoryOf(format);
  const valid = isValidNumberFormat(draft);
  const preview =
    category === 'Custom' && valid
      ? formatNumber(sample, { kind: 'custom', pattern: draft })
      : undefined;
  const decimal = decimalCategory(category);
  const currency = category === 'Currency' || category === 'Accounting';
  const options = decimalOptions(format);
  const locale = localeOf(current);
  const typed =
    category === 'Date' || category === 'Time' || category === 'Fraction' || category === 'Special';

  const types = typed ? typeChoices(category, locale) : [];
  const typeIndex = types.findIndex(([code]) => code.toLowerCase() === current.toLowerCase());

  function applyCustom(code: string) {
    if (!isValidNumberFormat(code)) return;
    const nextFormat = { kind: 'custom', pattern: code } as const;
    if (apply(nextFormat)) {
      setCustomSource(JSON.stringify(nextFormat));
      setInput(undefined);
      if (!BUILTIN_CODES.includes(code) && !codes.includes(code)) remember([...codes, code]);
    }
  }

  return (
    <section className="x-number-options" aria-label="Number options">
      <label className="x-pane-field">
        Choose Category
        <Select
          aria-label="Choose Category"
          optionIcons={categoryIcons}
          value={category}
          onChange={(event) => {
            const next = event.currentTarget.value as Category;
            setCustomSource(next === 'Custom' ? (source ?? null) : undefined);
            if (next !== 'Custom') apply(defaultCategory(next));
          }}
        >
          {CATEGORIES.map((name) => (
            <option key={name}>{name}</option>
          ))}
        </Select>
      </label>

      {decimal ? (
        <>
          <div className={currency ? 'x-number-currency' : undefined}>
            {currency ? (
              <label className="x-pane-field">
                Symbol
                <Select
                  aria-label="Symbol"
                  value={options.symbol}
                  displayLabel={options.symbol || 'None'}
                  onChange={(e) =>
                    apply(decimalFormat(category, { ...options, symbol: e.currentTarget.value }))
                  }
                >
                  {SYMBOLS.map(([symbol, label]) => (
                    <option key={symbol} value={symbol}>
                      {label}
                    </option>
                  ))}
                </Select>
              </label>
            ) : null}
            <DecimalPlaces
              value={options.places}
              onChange={(places) => apply(decimalFormat(category, { ...options, places }))}
            />
          </div>
          {category === 'Number' ? (
            <label className="x-pane-field x-pane-check">
              <input
                type="checkbox"
                checked={options.grouping}
                onChange={(e) =>
                  apply(decimalFormat(category, { ...options, grouping: e.currentTarget.checked }))
                }
              />
              Use thousands separator
            </label>
          ) : null}
          {category === 'Number' || category === 'Currency' ? (
            <label className="x-pane-field">
              Negative numbers
              <select
                size={4}
                aria-label="Negative numbers"
                value={options.negative}
                onChange={(e) =>
                  apply(decimalFormat(category, { ...options, negative: e.currentTarget.value }))
                }
              >
                {['minus', 'redminus', 'parentheses', 'redparentheses'].map((negative) => {
                  const shown = formatNumber(
                    -1234.1,
                    decimalFormat(category, { ...options, negative }),
                  );
                  return (
                    <option
                      key={negative}
                      value={negative}
                      style={shown.color ? { color: shown.color } : undefined}
                    >
                      {shown.text.trim()}
                      {shown.color ? ' (Red)' : ''}
                    </option>
                  );
                })}
              </select>
            </label>
          ) : null}
        </>
      ) : null}

      {typed ? (
        <>
          <label className="x-pane-field">
            Type
            <select
              aria-label="Type"
              size={Math.max(2, Math.min(10, types.length + (typeIndex < 0 ? 1 : 0)))}
              value={types[typeIndex]?.[0] ?? ''}
              onChange={(e) => apply(typeFormat(category, e.currentTarget.value))}
            >
              {typeIndex < 0 ? (
                <option value="" disabled>
                  {current}
                </option>
              ) : null}
              {types.map(([code, label]) => (
                <option key={code} value={code}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          {category !== 'Fraction' ? (
            <label className="x-pane-field">
              Locale (location)
              <Select
                aria-label="Locale (location)"
                value={locale}
                onChange={(e) => {
                  const next = e.currentTarget.value as Locale;
                  const choice = Math.max(0, typeIndex);
                  const nextTypes = typeChoices(category, next);
                  const pattern = (nextTypes[choice] ?? nextTypes[0])?.[0];
                  if (pattern !== undefined) apply(typeFormat(category, pattern));
                }}
              >
                {LOCALES.map(([code, name]) => (
                  <option key={code} value={code}>
                    {name}
                  </option>
                ))}
              </Select>
            </label>
          ) : null}
        </>
      ) : null}

      {category === 'Custom' ? (
        <form
          className="x-pane-field"
          onSubmit={(e) => {
            e.preventDefault();
            applyCustom(draft);
          }}
        >
          <div className="x-number-preview">
            <span>Sample</span>
            <output
              aria-label="Sample"
              style={preview?.color ? { color: preview.color } : undefined}
            >
              {preview?.text}
            </output>
          </div>
          <label htmlFor="custom-number-format">Type</label>
          <input
            id="custom-number-format"
            aria-label="Custom number format"
            aria-invalid={draft !== '' && !valid}
            value={draft}
            spellCheck={false}
            autoComplete="off"
            onChange={(e) => setDraft(e.currentTarget.value)}
          />
          <label className="x-pane-field">
            Format codes
            <select
              size={6}
              value={[...BUILTIN_CODES, ...codes].includes(draft) ? draft : ''}
              onChange={(e) => setDraft(e.currentTarget.value)}
            >
              {[...new Set([...BUILTIN_CODES, ...codes])].map((code) => (
                <option key={code} value={code}>
                  {code}
                </option>
              ))}
            </select>
          </label>
          <div className="x-pane-buttons">
            <button type="submit" className="x-pane-primary" disabled={!valid}>
              Apply
            </button>
            <button type="button" disabled={draft === current} onClick={() => setInput(undefined)}>
              Cancel
            </button>
            <button
              type="button"
              disabled={!codes.includes(draft)}
              onClick={() => remember(codes.filter((code) => code !== draft))}
            >
              Delete
            </button>
          </div>
        </form>
      ) : null}
    </section>
  );
}

function DecimalPlaces({ value, onChange }: { value: number; onChange: (value: number) => void }) {
  const [draft, setDraft] = useState<string>();
  function commit() {
    setDraft(undefined);
    if (draft !== undefined && /^\d+$/.test(draft)) {
      const next = Math.min(30, Number(draft));
      if (next !== value) onChange(next);
    }
  }
  return (
    <label className="x-pane-field">
      Decimal places
      <input
        type="number"
        min={0}
        max={30}
        value={draft ?? String(value)}
        onChange={(event) => {
          const next = event.currentTarget.value;
          if (event.nativeEvent instanceof InputEvent) setDraft(next);
          else if (next !== '') onChange(Math.max(0, Math.min(30, Number(next))));
        }}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            commit();
          }
        }}
      />
    </label>
  );
}
