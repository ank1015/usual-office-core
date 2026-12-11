import type { ChartSpec, DataRange } from '@usual-office/core/sheets';
import { type ReactNode, useEffect, useRef, useState } from 'react';

import { useEditor } from '../editor.tsx';
import { Icon } from '../../editor/ribbon/Icon.tsx';
import { setChartRangePicking } from './chartStore.ts';
import { Check, Field, Section } from './controls.tsx';
import { cutOf, newChartSpec, parseRange, rangeText, recut, specRange } from './data.ts';
import { sheetCells } from './insertChart.ts';
import { inEditor } from '../scope.ts';
import { eventElement } from '../../shadow.ts';

function dataOnly(data: DataRange, header: boolean): DataRange {
  if (!header) return data;
  const { range } = data;
  const vertical = range.startCol === range.endCol;
  return {
    ...data,
    range: {
      ...range,
      startRow: vertical ? Math.min(range.startRow + 1, range.endRow) : range.startRow,
      startCol: vertical ? range.startCol : Math.min(range.startCol + 1, range.endCol),
    },
  };
}

function DataButton({
  label,
  icon,
  disabled,
  onClick,
}: {
  label: string;
  icon: string;
  disabled?: boolean | undefined;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      className="chart-icon-button"
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={onClick}
    >
      <Icon icon={icon} size={14} />
    </button>
  );
}

/** Excel's "+ Add Field ⌄" at the foot of a list. */
function AddField({ disabled, onClick }: { disabled?: boolean; onClick: () => void }) {
  return (
    <button type="button" className="chart-add" disabled={disabled} onClick={onClick}>
      <Icon icon="add" size={14} />
      Add Field
      <Icon icon="chevron-down" size={12} />
    </button>
  );
}

function DataRow({
  label,
  children,
  move,
  remove,
}: {
  label: string;
  children: ReactNode;
  move?: { up?: (() => void) | undefined; down?: (() => void) | undefined };
  remove: () => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <li className="chart-data-item" aria-label={label}>
      <div className="chart-data-item-head">
        <button
          type="button"
          className="chart-data-item-name"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        >
          {label}
        </button>
        {move ? (
          <>
            <DataButton
              label={`Move ${label} down`}
              icon="data:arrow-down"
              disabled={!move.down}
              onClick={() => move.down?.()}
            />
            <DataButton
              label={`Move ${label} up`}
              icon="data:arrow-up"
              disabled={!move.up}
              onClick={() => move.up?.()}
            />
          </>
        ) : null}
        <DataButton label={`Remove ${label}`} icon="data:delete" onClick={remove} />
        <DataButton
          label={`Edit ${label}`}
          icon={open ? 'chevron-up' : 'chevron-down'}
          onClick={() => setOpen(!open)}
        />
      </div>
      {open ? <div className="chart-data-detail">{children}</div> : null}
    </li>
  );
}

export function ChartExcelData({
  spec,
  nameOf,
  update,
}: {
  spec: ChartSpec;
  nameOf: (index: number) => string;
  update: (next: ChartSpec) => boolean;
}) {
  const editor = useEditor();
  const { sheet, sheets, selection } = editor;
  const whole = specRange(spec);
  const cut = cutOf(spec);
  const [adding, setAdding] = useState<'axis' | 'values'>();
  const [pick, setPick] = useState<{ label: string; put: (next: DataRange) => void }>();
  const restore = useRef<(() => void) | undefined>(undefined);
  const reference = (data: DataRange) => '=' + rangeText(data, sheets, sheet);
  const categories =
    spec.kind === 'scatter' || spec.kind === 'bubble'
      ? 'Horizontal Axis Values'
      : 'Horizontal Axis Labels';
  const values =
    spec.kind === 'bar' ? 'Bar Values' : spec.kind === 'line' ? 'Line Values' : 'Column Values';

  function finish(useRange: boolean) {
    if (!pick) return;
    setChartRangePicking(editor, false);
    setPick(undefined);
    if (useRange) pick.put({ sheet, range: selection.last });
    restore.current?.();
    restore.current = undefined;
  }

  useEffect(() => {
    if (!pick) return;
    const onKey = (event: KeyboardEvent) => {
      if (
        !eventElement(event)?.closest('.grid, .formula, .chart-pick-range') ||
        !inEditor(editor, event)
      )
        return;
      if (event.key !== 'Enter' && event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      finish(event.key === 'Enter');
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  });
  useEffect(
    () => () => {
      setChartRangePicking(editor.scope, false);
      restore.current?.();
    },
    [editor.scope],
  );

  function rangeField(label: string, shown: DataRange | undefined, put: (next: DataRange) => void) {
    return (
      <div className="chart-data-reference">
        <Field
          label={label}
          value={shown === undefined ? '' : reference(shown)}
          placeholder="Select a range"
          onCommit={(input) => {
            const parsed = parseRange(input.trim().replace(/^=/, ''), sheets, sheet, (id) => {
              const layout = editor.workbook.layout(id);
              return { rows: layout.rowCount, columns: layout.columnCount };
            });
            if (parsed) put(parsed);
            else if (input.trim() !== '')
              editor.setError({
                operation: 'updateChart',
                message: `"${input}" is not a range of cells.`,
              });
          }}
        />
        <DataButton
          label={`Pick ${label.toLowerCase()}`}
          icon="data:pick-range"
          onClick={() => {
            restore.current = () => editor.setSelection(selection);
            setPick({ label, put });
            setChartRangePicking(editor, true);
            editor.focusGrid();
          }}
        />
      </div>
    );
  }

  /** Changing individual ranges keeps the previous labels and names while removing the
   * shared implicit header row from their references. Data edits then address exactly the cells
   * the user picks, including the first row or column. */
  function explicit(): ChartSpec {
    if (!spec.header) return spec;
    return {
      ...spec,
      header: false,
      ...(spec.labels ? { labels: dataOnly(spec.labels, true) } : {}),
      series: spec.series.map((item, i) => {
        const name = nameOf(i);
        return {
          ...item,
          range: dataOnly(item.range, true),
          ...(name === `Series ${i + 1}` ? {} : { name }),
        };
      }),
    };
  }

  function changeSeries(index: number, next: DataRange) {
    const manual = explicit();
    const series = manual.series.map((item, i) => (i === index ? { ...item, range: next } : item));
    if (index === series.length) series.push({ range: next });
    if (update({ ...manual, series })) setAdding(undefined);
  }

  function moveSeries(index: number, to: number) {
    const series = [...spec.series];
    const source = series[index];
    const target = series[to];
    if (!source || !target) return;
    series[index] = target;
    series[to] = source;
    update({ ...spec, series });
  }

  function changeLabels(next: DataRange) {
    if (update({ ...explicit(), labels: next })) setAdding(undefined);
  }

  function changeSource(next: DataRange) {
    if (next.sheet !== sheet) {
      update(recut(spec, next, cut));
      return;
    }
    const fresh = newChartSpec(next.range, sheetCells(editor), spec.kind === 'histogram');
    const { labels: _labels, ...rest } = spec;
    update({
      ...rest,
      header: fresh.header ?? false,
      ...(fresh.labels ? { labels: fresh.labels } : {}),
      series: fresh.series.map((item, i) => ({ ...spec.series[i], ...item })),
    });
  }

  return (
    <div className="chart-excel-data">
      <Section title="Source" initiallyOpen>
        {rangeField('Source range', whole, changeSource)}
        <Section title="More Options">
          {whole ? (
            <div className="chart-checks">
              <Check
                label="Switch Row/Column"
                checked={!cut.byColumns}
                onChange={(on) => update(recut(spec, whole, { ...cut, byColumns: !on }))}
              />
              <Check
                label="First row or column contains series names"
                checked={cut.header}
                onChange={(header) => update({ ...spec, header })}
              />
            </div>
          ) : null}
        </Section>
      </Section>
      <Section title="Setup" initiallyOpen>
        <h3>{categories}</h3>
        <ul className="chart-data-list" aria-label={categories}>
          {spec.labels ? (
            <DataRow
              label={reference(dataOnly(spec.labels, cut.header))}
              move={{}}
              remove={() => {
                const { labels: _labels, ...rest } = spec;
                update(rest);
              }}
            >
              {rangeField('Categories range', dataOnly(spec.labels, cut.header), changeLabels)}
            </DataRow>
          ) : null}
          <li>
            <AddField disabled={spec.labels !== undefined} onClick={() => setAdding('axis')} />
            {adding === 'axis' && !spec.labels
              ? rangeField('Categories range', undefined, changeLabels)
              : null}
          </li>
        </ul>
        <h3>{values}</h3>
        <ul className="chart-data-list" aria-label={values}>
          {spec.series.map((item, i) => {
            const name = nameOf(i);
            return (
              <DataRow
                key={`${reference(item.range)}-${i}`}
                label={name}
                move={{
                  up: i > 0 ? () => moveSeries(i, i - 1) : undefined,
                  down: i + 1 < spec.series.length ? () => moveSeries(i, i + 1) : undefined,
                }}
                remove={() =>
                  update({ ...spec, series: spec.series.filter((_, index) => i !== index) })
                }
              >
                <Field
                  label="Series Name"
                  value={name}
                  onCommit={(text) => {
                    const series = spec.series.map((s, index) => {
                      if (i !== index) return s;
                      const { name: _name, ...rest } = s;
                      return text.trim() ? { ...rest, name: text.trim() } : rest;
                    });
                    update({ ...spec, series });
                  }}
                />
                {rangeField('Series values', dataOnly(item.range, cut.header), (next) =>
                  changeSeries(i, next),
                )}
              </DataRow>
            );
          })}
          <li>
            <AddField onClick={() => setAdding('values')} />
            {adding === 'values'
              ? rangeField('New series values', undefined, (next) =>
                  changeSeries(spec.series.length, next),
                )
              : null}
          </li>
        </ul>
      </Section>
      {pick ? (
        <div className="x-range-picker chart-pick-range" role="dialog" aria-label={pick.label}>
          <span className="x-range-picker-title">{pick.label}</span>
          <span className="x-range-picker-ref">{reference({ sheet, range: selection.last })}</span>
          <DataButton
            label="Use selected range"
            icon="data:pick-range"
            onClick={() => finish(true)}
          />
          <DataButton label="Cancel range selection" icon="dismiss" onClick={() => finish(false)} />
        </div>
      ) : null}
    </div>
  );
}
