// The chart editor, a sidebar as in Sheets: Setup (the chart's type, its data range, its X-axis
// and series, how the data is cut) and Customize (`ChartCustomize.tsx`). It edits the
// selected chart; each change is one change of the chart's spec, undone as one.

import type { ChartKind, ChartSpec, DataRange, Stacking } from '@usual-office/core/sheets';
import { toA1 } from '@usual-office/core/sheets';
import { useEffect, useId, useLayoutEffect, useRef } from 'react';

import { useEditor } from '../editor.tsx';
import { closePanel, usePanel } from '../panels.ts';
import {
  CHART_UI,
  leaveChart,
  useSelectedChart,
  useChartPage,
  setChartPage,
  useChartRibbonPane,
  useEditingChartTitle,
} from './chartStore.ts';
import { seriesColor, seriesName } from './ChartSvg.tsx';
import { ChartCustomize } from './ChartCustomize.tsx';
import { ChartExcelData } from './ChartExcelData.tsx';
import { Check, Cross, Field, Row, Select } from './controls.tsx';
import { cutOf, parseRange, rangeText, recut, specRange } from './data.ts';
import { useCharts } from './useCharts.ts';
import './chart.css';

/** The chart type picker's choices: a type and how it stacks. */
const TYPES: { value: string; label: string; kind: ChartKind; stacking: Stacking }[] = [
  { value: 'line', label: 'Line chart', kind: 'line', stacking: 'none' },
  { value: 'column', label: 'Column chart', kind: 'column', stacking: 'none' },
  { value: 'column-stacked', label: 'Stacked column chart', kind: 'column', stacking: 'stacked' },
  {
    value: 'column-percent',
    label: '100% stacked column chart',
    kind: 'column',
    stacking: 'percent',
  },
  { value: 'bar', label: 'Bar chart', kind: 'bar', stacking: 'none' },
  { value: 'bar-stacked', label: 'Stacked bar chart', kind: 'bar', stacking: 'stacked' },
  { value: 'bar-percent', label: '100% stacked bar chart', kind: 'bar', stacking: 'percent' },
  { value: 'area', label: 'Area chart', kind: 'area', stacking: 'none' },
  { value: 'area-stacked', label: 'Stacked area chart', kind: 'area', stacking: 'stacked' },
  { value: 'area-percent', label: '100% stacked area chart', kind: 'area', stacking: 'percent' },
  { value: 'pie', label: 'Pie chart', kind: 'pie', stacking: 'none' },
  { value: 'doughnut', label: 'Doughnut chart', kind: 'doughnut', stacking: 'none' },
  { value: 'scatter', label: 'Scatter chart', kind: 'scatter', stacking: 'none' },
  { value: 'combo', label: 'Combo chart', kind: 'combo', stacking: 'none' },
  ...(
    [
      ['bubble', 'Bubble'],
      ['histogram', 'Histogram'],
      ['pareto', 'Pareto'],
      ['boxAndWhisker', 'Box and Whisker'],
      ['treemap', 'Treemap'],
      ['sunburst', 'Sunburst'],
      ['waterfall', 'Waterfall'],
      ['radar', 'Radar'],
      ['funnel', 'Funnel'],
    ] as const
  ).map(([kind, label]) => ({ value: kind, kind, label, stacking: 'none' as const })),
];

const STACKABLE: ChartKind[] = ['column', 'bar', 'area', 'line'];

function typeOf(spec: ChartSpec) {
  const stacking = STACKABLE.includes(spec.kind) ? (spec.stacking ?? 'none') : 'none';
  return (
    TYPES.find((t) => t.kind === spec.kind && t.stacking === stacking)?.value ??
    TYPES.find((t) => t.kind === spec.kind)?.value ??
    'column'
  );
}

export function ChartEditor() {
  const editor = useEditor();
  const id = useSelectedChart();
  const view = useCharts().find((v) => v.chart.id === id);
  const tab = useChartPage();
  const editingTitle = useEditingChartTitle();
  const { opened } = usePanel();
  const ribbon = useChartRibbonPane();
  const title = ribbon ? 'Chart' : 'Chart editor';
  const aside = useRef<HTMLElement>(null);
  const tabs = useId();

  // Mark the enclosing `.editor` while the sidebar is mounted, avoiding `.editor:has(.chart-editor)`.
  const shown = view !== undefined;
  useLayoutEffect(() => {
    if (!shown) return;
    const host = aside.current?.closest('.editor');
    if (!host) return;
    host.setAttribute('data-chart-editor', '');
    return () => host.removeAttribute('data-chart-editor');
  }, [shown]);

  // Without its chart (deleted, or on another sheet), the editor closes.
  useEffect(() => {
    if (view === undefined) closePanel(editor.scope);
  }, [view, editor.scope]);

  // Beside the grid, from the formula bar down.
  useLayoutEffect(() => {
    const el = aside.current;
    const bar = el?.closest('.editor')?.querySelector('.formula');
    if (el && bar) el.style.top = `${bar.getBoundingClientRect().top}px`;
  });

  if (view === undefined || id === undefined) return null;
  const { chart, data } = view;
  const { spec } = chart;
  const { sheets, sheet } = editor;
  const update = (next: ChartSpec) => editor.apply({ type: 'updateChart', chart: id, spec: next });
  const text = (range: DataRange) => rangeText(range, sheets, sheet);
  const parse = (input: string) =>
    parseRange(input, sheets, sheet, (s) => {
      const layout = editor.workbook.layout(s);
      return { rows: layout.rowCount, columns: layout.columnCount };
    });
  const refuse = (input: string) =>
    editor.setError({ operation: 'updateChart', message: `"${input}" is not a range of cells.` });
  const whole = specRange(spec);
  const cut = cutOf(spec);
  const names = 'error' in data ? undefined : data;
  // A pie's labels are its slices' names: Sheets calls them Label, not X-axis.
  const axis = spec.kind === 'pie' || spec.kind === 'doughnut' ? 'Label' : 'X-axis';
  const nameOf = (i: number) => (names ? seriesName(names, i) : `Series ${i + 1}`);

  const setup = (
    <>
      <Row label="Chart type">
        <Select
          label="Chart type"
          value={typeOf(spec)}
          options={TYPES.map((t) => [t.value, t.label] as const)}
          onChange={(value) => {
            const type = TYPES.find((t) => t.value === value);
            if (type) {
              const next = { ...spec, kind: type.kind, stacking: type.stacking };
              if (type.kind !== spec.kind) delete next.insertOptions;
              update(next);
            }
          }}
        />
      </Row>
      {STACKABLE.includes(spec.kind) ? (
        <Row label="Stacking">
          <Select<Stacking>
            label="Stacking"
            value={spec.stacking ?? 'none'}
            options={[
              ['none', 'None'],
              ['stacked', 'Standard'],
              ['percent', '100%'],
            ]}
            onChange={(stacking) => update({ ...spec, stacking })}
          />
        </Row>
      ) : null}
      <Row label="Data range">
        <Field
          label="Data range"
          value={whole ? text(whole) : ''}
          placeholder="A1:B10"
          onCommit={(input) => {
            const range = parse(input);
            if (range === undefined) refuse(input);
            else update(recut(spec, range, cut));
          }}
        />
      </Row>
      <Row label={axis}>
        {spec.labels ? (
          <div className="chart-line">
            <Field
              label={`${axis} range`}
              value={text(spec.labels)}
              onCommit={(input) => {
                const range = parse(input);
                if (range === undefined) refuse(input);
                else update({ ...spec, labels: range });
              }}
            />
            <button
              type="button"
              className="chart-icon-button"
              aria-label={`Remove ${axis}`}
              onClick={() => {
                const { labels: _, ...rest } = spec;
                update(rest);
              }}
            >
              <Cross />
            </button>
          </div>
        ) : (
          <button
            type="button"
            className="chart-add"
            onClick={() => {
              if (whole) update(recut(spec, whole, { ...cut, labels: true }));
            }}
            disabled={whole === undefined}
          >
            Add {axis}
          </button>
        )}
      </Row>
      <Row label="Series">
        <ul className="chart-series" aria-label="Series">
          {spec.series.map((s, i) => (
            <li key={i} className="chart-line" aria-label={nameOf(i)}>
              <span className="chart-swatch" style={{ background: seriesColor(spec, i) }} />
              <Field
                label={`${nameOf(i)} range`}
                value={text(s.range)}
                onCommit={(input) => {
                  const range = parse(input);
                  if (range === undefined) return refuse(input);
                  update({
                    ...spec,
                    series: spec.series.map((old, j) => (j === i ? { ...old, range } : old)),
                  });
                }}
              />
              <button
                type="button"
                className="chart-icon-button"
                aria-label={`Remove ${nameOf(i)}`}
                onClick={() => update({ ...spec, series: spec.series.filter((_, j) => j !== i) })}
              >
                <Cross />
              </button>
            </li>
          ))}
        </ul>
        <Field
          key={spec.series.length}
          label="Add series"
          value=""
          placeholder="Add series: range such as C1:C10"
          onCommit={(input) => {
            if (input.trim() === '') return;
            const range = parse(input);
            if (range === undefined) refuse(input);
            else update({ ...spec, series: [...spec.series, { range }] });
          }}
        />
      </Row>
      {whole ? (
        <div className="chart-checks">
          <Check
            label="Switch rows / columns"
            checked={!cut.byColumns}
            onChange={(on) => update(recut(spec, whole, { ...cut, byColumns: !on }))}
          />
          <Check
            label={
              cut.byColumns
                ? `Use row ${whole.range.startRow + 1} as headers`
                : `Use column ${columnName(whole.range.startCol)} as headers`
            }
            checked={cut.header}
            onChange={(header) => update({ ...spec, header })}
          />
          <Check
            label={
              cut.byColumns
                ? `Use column ${columnName(whole.range.startCol)} as labels`
                : `Use row ${whole.range.startRow + 1} as labels`
            }
            checked={cut.labels}
            onChange={(labels) => update(recut(spec, whole, { ...cut, labels }))}
          />
        </div>
      ) : null}
    </>
  );

  return (
    <aside
      ref={aside}
      className="chart-editor"
      data-ribbon={ribbon || undefined}
      aria-label={title}
      {...{ [CHART_UI]: '' }}
    >
      <header className="chart-editor-head">
        <h2>{title}</h2>
        <button
          type="button"
          className="chart-icon-button"
          aria-label="Close chart editor"
          onClick={() => {
            if (ribbon) closePanel(editor);
            else leaveChart(editor, 'chart');
            editor.focusGrid();
          }}
        >
          <Cross />
        </button>
      </header>
      <div className="chart-tabs" role="tablist" aria-label={title}>
        {(['setup', 'customize'] as const).map((t) => (
          <button
            key={t}
            type="button"
            role="tab"
            id={`${tabs}-${t}`}
            aria-selected={tab === t}
            aria-controls={`${tabs}-panel`}
            onClick={() => setChartPage(editor, t)}
          >
            {t === 'setup' ? (ribbon ? 'Data' : 'Setup') : ribbon ? 'Format' : 'Customize'}
          </button>
        ))}
      </div>
      <div
        className="chart-editor-body"
        role="tabpanel"
        id={`${tabs}-panel`}
        aria-labelledby={`${tabs}-${tab}`}
      >
        {tab === 'setup' ? (
          ribbon ? (
            <ChartExcelData spec={spec} update={update} nameOf={nameOf} />
          ) : (
            setup
          )
        ) : (
          <ChartCustomize
            key={opened}
            editingTitle={editingTitle}
            spec={spec}
            update={update}
            nameOf={nameOf}
            ribbon={ribbon}
          />
        )}
      </div>
    </aside>
  );
}

function columnName(col: number) {
  return toA1(0, col).slice(0, -1);
}
