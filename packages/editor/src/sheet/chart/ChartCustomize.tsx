// The chart editor's Customize tab, as Sheets': chart style, the pie, titles, series (colour,
// type, axis, line, points, data labels, trendline), legend, each axis, gridlines and ticks.
// Each control makes one change of the spec; what is set back to its default is left out of it.

import {
  type AxisOptions,
  type ChartSeries,
  type ChartSpec,
  type DataLabels,
  type Gridlines,
  isValidNumberFormat,
  type LabelPosition,
  type LegendPosition,
  type NumberFormat,
  type PieLabel,
  type PointShape,
  type SeriesKind,
  type Trendline,
  type TrendlineKind,
} from '@usual-office/core/sheets';
import { useRef, useState } from 'react';

import { Icon } from '../../editor/ribbon/Icon.tsx';
import { useEditor } from '../editor.tsx';
import {
  hasDataTable,
  withDataTable,
  titlePosition,
  seriesColor,
  type ChartTextStyle,
} from './look.ts';
import { Check, ColorButton, Field, Row, Section, Select } from './controls.tsx';

const LEGENDS: [LegendPosition, string][] = [
  ['auto', 'Auto'],
  ['top', 'Top'],
  ['bottom', 'Bottom'],
  ['left', 'Left'],
  ['right', 'Right'],
  ['inside', 'Inside'],
  ['none', 'None'],
];

type TitleKey = 'title' | 'subtitle' | 'xAxisTitle' | 'yAxisTitle';
const TITLES: [TitleKey, string][] = [
  ['title', 'Chart title'],
  ['subtitle', 'Chart subtitle'],
  ['xAxisTitle', 'Horizontal axis title'],
  ['yAxisTitle', 'Vertical axis title'],
];

/** The chart fonts: the app's, then the toolbar's fonts. */
const FONTS = ['Arial', 'Georgia', 'Times New Roman', 'Courier New', 'Verdana', 'Trebuchet MS'];

const PIE_LABELS: [PieLabel, string][] = [
  ['none', 'None'],
  ['percent', 'Percentage'],
  ['value', 'Value'],
  ['label', 'Label'],
];

const HOLES: [string, string][] = [
  ['0', 'None'],
  ['25', '25%'],
  ['50', '50%'],
  ['75', '75%'],
];

const SHAPES: [PointShape, string][] = [
  ['circle', 'Circle'],
  ['triangle', 'Triangle'],
  ['square', 'Square'],
  ['diamond', 'Diamond'],
  ['star', 'Star'],
  ['polygon', 'Polygon'],
];

const BAR_POSITIONS: [LabelPosition, string][] = [
  ['auto', 'Auto'],
  ['center', 'Center'],
  ['insideEnd', 'Inside end'],
  ['insideBase', 'Inside base'],
  ['outsideEnd', 'Outside end'],
];

const POINT_POSITIONS: [LabelPosition, string][] = [
  ['auto', 'Auto'],
  ['center', 'Center'],
  ['above', 'Above'],
  ['below', 'Below'],
  ['left', 'Left'],
  ['right', 'Right'],
];

/** Excel's Label Position choices for bars and for points and lines. */
/** The button that puts one of an axis's values back to Auto. */
function resetButton(label: string, disabled: boolean, run: () => void) {
  return (
    <button
      type="button"
      className="chart-icon-button"
      aria-label={`Reset ${label}`}
      disabled={disabled}
      onClick={run}
    >
      <Icon icon="undo" size={14} />
    </button>
  );
}

const EXCEL_BAR_POSITIONS: [LabelPosition, string][] = [
  ['center', 'Center'],
  ['insideEnd', 'Inside End'],
  ['insideBase', 'Inside Base'],
  ['outsideEnd', 'Outside End'],
];

const EXCEL_POINT_POSITIONS: [LabelPosition, string][] = [
  ['center', 'Center'],
  ['left', 'Left'],
  ['right', 'Right'],
  ['above', 'Above'],
  ['below', 'Below'],
];

const TRENDS: [TrendlineKind, string][] = [
  ['linear', 'Linear'],
  ['exponential', 'Exponential'],
  ['polynomial', 'Polynomial'],
  ['logarithmic', 'Logarithmic'],
  ['power', 'Power series'],
  ['movingAverage', 'Moving average'],
];

const pixels = (sizes: number[], none?: string) =>
  sizes.map((n) => [String(n), n === 0 && none ? none : `${n}px`] as const);
const counts = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, i) => [String(from + i), String(from + i)] as const);

/** The number formats an axis's labels or a series' data labels can be written in. */
const FORMATS = [
  ['source', 'From source data'],
  ['number', 'Number'],
  ['rounded', 'Number, rounded'],
  ['percent', 'Percent'],
  ['scientific', 'Scientific'],
  ['currency', 'Currency'],
  ['currencyRounded', 'Currency, rounded'],
  ['custom', 'Custom'],
] as const;
type FormatChoice = (typeof FORMATS)[number][0];
const ROUNDED = '#,##0';

function choiceOf(format: NumberFormat | undefined): FormatChoice {
  if (format === undefined) return 'source';
  if (format.kind === 'custom') return format.pattern === ROUNDED ? 'rounded' : 'custom';
  return FORMATS.some(([v]) => v === format.kind) ? (format.kind as FormatChoice) : 'custom';
}

function formatOf(choice: FormatChoice, pattern: string): NumberFormat | undefined {
  switch (choice) {
    case 'source':
      return undefined;
    case 'rounded':
      return { kind: 'custom', pattern: ROUNDED };
    case 'custom':
      return { kind: 'custom', pattern };
    default:
      return { kind: choice };
  }
}

/** Options whose `false` is a choice, not their default (absent, they are automatic). */
const CHOSEN_OFF = new Set(['major']);

/** An object without the keys whose values are absent or off: as the file leaves them out. */
function trimmed<T extends object>(value: Patch<T>): T {
  return Object.fromEntries(
    Object.entries(value).filter(
      ([k, v]) =>
        v !== undefined &&
        (v !== false || CHOSEN_OFF.has(k)) &&
        !(typeof v === 'object' && v !== null && Object.keys(v).length === 0),
    ),
  ) as T;
}

/** A number typed in a box; `undefined` for an empty box, `null` when it is not a number. */
function numberOf(text: string): number | undefined | null {
  if (text.trim() === '') return undefined;
  const n = Number(text);
  return Number.isFinite(n) ? n : null;
}

type Patch<T> = { [K in keyof T]?: T[K] | undefined };

/** A number format chooser, with a box for a custom pattern. */
function FormatPicker({
  label,
  value,
  onChange,
}: {
  label: string;
  value: NumberFormat | undefined;
  onChange: (format: NumberFormat | undefined) => void;
}) {
  const { setError } = useEditor();
  const choice = choiceOf(value);
  return (
    <>
      <Row label={label}>
        <Select<FormatChoice>
          label={label}
          value={choice}
          options={FORMATS}
          onChange={(next) => onChange(formatOf(next, value?.pattern ?? '0.00'))}
        />
      </Row>
      {choice === 'custom' ? (
        <Row label="Custom pattern">
          <Field
            label={`${label} pattern`}
            value={value?.pattern ?? ''}
            placeholder="#,##0.00"
            onCommit={(pattern) => {
              if (isValidNumberFormat(pattern)) onChange({ kind: 'custom', pattern });
              else
                setError({
                  operation: 'updateChart',
                  message: `"${pattern}" is not a number format.`,
                });
            }}
          />
        </Row>
      ) : null}
    </>
  );
}

type AxisKey = 'horizontalAxis' | 'verticalAxis' | 'rightVerticalAxis';

const TICK_POSITIONS = [
  ['none', 'None'],
  ['inside', 'Inside'],
  ['outside', 'Outside'],
  ['cross', 'Cross'],
] as const;

type Appearance = NonNullable<ChartSpec['appearance']>;
type AxisAppearance = NonNullable<AxisOptions['appearance']>;

function TextFormatting({
  label,
  text,
  set,
  defaultSize,
}: {
  label: string;
  text: ChartTextStyle | undefined;
  set: (next: ChartTextStyle) => void;
  defaultSize: number;
}) {
  return (
    <>
      <Row label="Font size">
        <Field
          label={`${label} font size`}
          value={String(text?.size ?? defaultSize)}
          onCommit={(value) => {
            const size = Number(value);
            if (Number.isInteger(size) && size >= 6 && size <= 72) set({ ...text, size });
          }}
        />
      </Row>
      <div className="chart-checks">
        <Check
          label={`${label} bold`}
          checked={!!text?.bold}
          onChange={(bold) => set({ ...text, bold })}
        />
        <Check
          label={`${label} italic`}
          checked={!!text?.italic}
          onChange={(italic) => set({ ...text, italic })}
        />
      </div>
      <Row label="Text color">
        <ColorButton
          label={`${label} text color`}
          value={text?.color}
          onPick={(color) => set(trimmed<ChartTextStyle>({ ...text, color: color ?? undefined }))}
        />
      </Row>
    </>
  );
}

export function ChartCustomize({
  editingTitle,
  spec,
  update,
  nameOf,
  ribbon,
}: {
  spec: ChartSpec;
  editingTitle: boolean;
  update: (spec: ChartSpec) => boolean;
  nameOf: (i: number) => string;
  ribbon: boolean;
}) {
  const { setError } = useEditor();
  const [title, setTitle] = useState<TitleKey>('title');
  const [series, setSeries] = useState(0);
  const [vertical, setVertical] = useState<'verticalAxis' | 'rightVerticalAxis'>('verticalAxis');
  const [gridAxis, setGridAxis] = useState<AxisKey>('verticalAxis');
  const selectedSeries = Math.min(series, Math.max(0, spec.series.length - 1));
  const pie = spec.kind === 'pie' || spec.kind === 'doughnut';
  const bar = spec.kind === 'bar';
  const scatter = spec.kind === 'scatter';
  const hasRight = !bar && !scatter && spec.series.some((s) => s.rightAxis);
  const rightAxisChart = ['column', 'line', 'area', 'combo'].includes(spec.kind);
  /** Whether an axis is of values (else of labels). */
  const ofValues = (key: AxisKey) =>
    scatter || (bar ? key === 'horizontalAxis' : key !== 'horizontalAxis');
  const set = <K extends keyof ChartSpec>(key: K, value: ChartSpec[K] | undefined) => {
    const next = { ...spec };
    if (value === undefined) delete next[key];
    else next[key] = value;
    update(next);
  };
  const appearance = spec.appearance ?? {};
  const setAppearance = (patch: Partial<Appearance>) =>
    set('appearance', { ...appearance, ...patch });
  const axisOf = (key: AxisKey): AxisOptions => spec[key] ?? {};
  const setAxis = (key: AxisKey, patch: Patch<AxisOptions>) => {
    const next = trimmed<AxisOptions>({ ...axisOf(key), ...patch });
    if (next.gridlines) next.gridlines = trimmed<Gridlines>(next.gridlines);
    set(key, trimmed<AxisOptions>(next));
  };
  const setGrid = (key: AxisKey, patch: Patch<Gridlines>) =>
    setAxis(key, { gridlines: trimmed<Gridlines>({ ...axisOf(key).gridlines, ...patch }) });
  const lastLegend = useRef<LegendPosition>('bottom');
  const lastTitle = useRef<ReturnType<typeof titlePosition>>('above');
  const showTitle = titlePosition(spec) !== 'none' && !!spec.title;
  const showLegend = spec.legend !== 'none';
  const canSetGap = ['column', 'bar', 'combo', 'histogram'].includes(spec.kind);
  const setGap = (value: string) => {
    const gap = numberOf(value);
    if (gap === undefined)
      set('appearance', trimmed<Appearance>({ ...appearance, gapWidth: undefined }));
    else if (
      gap !== null &&
      Number.isInteger(gap) &&
      gap >= 0 &&
      gap <= 500 &&
      gap !== appearance.gapWidth
    )
      setAppearance({ gapWidth: gap });
  };
  const gap = (slider: boolean) => (
    <Row label={slider ? 'Gap Width' : 'Gap width (%)'}>
      <div className="chart-axis-value">
        {slider ? (
          <input
            key={appearance.gapWidth}
            type="range"
            aria-label="Adjust gap width"
            min={0}
            max={500}
            defaultValue={appearance.gapWidth ?? 219}
            onPointerUp={(e) => setGap(e.currentTarget.value)}
            onKeyUp={(e) => {
              if (
                e.key.startsWith('Arrow') ||
                ['Home', 'End', 'PageUp', 'PageDown'].includes(e.key)
              )
                setGap(e.currentTarget.value);
            }}
          />
        ) : null}
        <Field
          label="Gap width"
          value={appearance.gapWidth?.toString() ?? (slider ? '219' : '')}
          placeholder="Auto"
          onCommit={setGap}
        />
        {slider ? (
          <button
            type="button"
            className="chart-icon-button"
            aria-label="Reset gap width"
            disabled={appearance.gapWidth === undefined}
            onClick={() => setGap('')}
          >
            <Icon icon="undo" size={14} />
          </button>
        ) : null}
      </div>
    </Row>
  );

  /** The options of one axis, as its section shows them. */
  const axisControls = (key: AxisKey, name: string) => {
    const options = axisOf(key);
    const axisAppearance = options.appearance;
    const updateAxisAppearance = (patch: Patch<AxisAppearance>) =>
      setAxis(key, { appearance: trimmed<AxisAppearance>({ ...axisAppearance, ...patch }) });
    const values = ofValues(key);
    const end = (which: 'min' | 'max') => (
      <Row label={which === 'min' ? 'Minimum' : 'Maximum'}>
        <Field
          label={`${name} ${which === 'min' ? 'minimum' : 'maximum'}`}
          value={options[which] === undefined ? '' : String(options[which])}
          placeholder="Auto"
          onCommit={(text) => {
            const n = numberOf(text);
            if (n === null)
              setError({ operation: 'updateChart', message: `"${text}" is not a number.` });
            else setAxis(key, { [which]: n });
          }}
        />
      </Row>
    );
    const unit = (which: 'majorUnit' | 'minorUnit' | 'crossesAt', label: string) => (
      <Row label={label}>
        <Field
          label={`${name} ${label.toLowerCase()}`}
          value={axisAppearance?.[which] === undefined ? '' : String(axisAppearance[which])}
          placeholder="Auto"
          onCommit={(text) => {
            const n = numberOf(text);
            if (n !== null && (n === undefined || which === 'crossesAt' || n > 0))
              updateAxisAppearance({ [which]: n });
          }}
        />
      </Row>
    );
    return (
      <>
        <div className="chart-checks">
          <Check
            label={`Show ${name.toLowerCase()} labels`}
            checked={!options.hideLabels}
            onChange={(on) => setAxis(key, { hideLabels: !on })}
          />
          <Check
            label={`Reverse ${name.toLowerCase()} order`}
            checked={options.reverse === true}
            onChange={(reverse) => setAxis(key, { reverse })}
          />
          {values ? (
            <Check
              label={`${name}: log scale`}
              checked={options.logScale === true}
              onChange={(logScale) => setAxis(key, { logScale })}
            />
          ) : null}
        </div>
        {values ? (
          <>
            {end('min')}
            {end('max')}
            {unit('majorUnit', 'Major unit')}
            {unit('minorUnit', 'Minor unit')}
            <FormatPicker
              label={`${name} number format`}
              value={options.format}
              onChange={(format) => setAxis(key, { format })}
            />
          </>
        ) : null}
        {unit('crossesAt', 'Crosses at')}
        <Row label="Major tick marks">
          <Select
            label={`${name} major tick marks`}
            value={
              axisAppearance?.majorTicks ?? (options.gridlines?.majorTicks ? 'outside' : 'none')
            }
            options={TICK_POSITIONS}
            onChange={(majorTicks) => updateAxisAppearance({ majorTicks })}
          />
        </Row>
        <Row label="Minor tick marks">
          <Select
            label={`${name} minor tick marks`}
            value={
              axisAppearance?.minorTicks ?? (options.gridlines?.minorTicks ? 'outside' : 'none')
            }
            options={TICK_POSITIONS}
            onChange={(minorTicks) => updateAxisAppearance({ minorTicks })}
          />
        </Row>
        <TextFormatting
          label={name}
          text={axisAppearance?.text}
          defaultSize={11}
          set={(text) => updateAxisAppearance({ text })}
        />
      </>
    );
  };

  /** An axis's section in Excel's Format pane: Display axis, Gap Width (the category axis of
   * bars), Bounds and Units (an axis of values), Tick Marks, reverse order, where the other axis
   * crosses, and its labels. */
  const excelAxis = (key: AxisKey, name: string) => {
    const options = axisOf(key);
    const axisAppearance = options.appearance;
    const updateAxisAppearance = (patch: Patch<AxisAppearance>) =>
      setAxis(key, { appearance: trimmed<AxisAppearance>({ ...axisAppearance, ...patch }) });
    const values = ofValues(key);
    const bound = (which: 'min' | 'max', label: string) => (
      <Row label={label}>
        <div className="chart-axis-value">
          <Field
            label={`${name} ${label.toLowerCase()}`}
            value={options[which] === undefined ? '' : String(options[which])}
            placeholder="Auto"
            onCommit={(text) => {
              const n = numberOf(text);
              if (n === null)
                setError({ operation: 'updateChart', message: `"${text}" is not a number.` });
              else setAxis(key, { [which]: n });
            }}
          />
          {resetButton(`${name} ${label.toLowerCase()}`, options[which] === undefined, () =>
            setAxis(key, { [which]: undefined }),
          )}
        </div>
      </Row>
    );
    const unit = (which: 'majorUnit' | 'minorUnit', label: string) => (
      <Row label={label}>
        <div className="chart-axis-value">
          <Field
            label={`${name} ${label.toLowerCase()}`}
            value={axisAppearance?.[which] === undefined ? '' : String(axisAppearance[which])}
            placeholder="Auto"
            onCommit={(text) => {
              const n = numberOf(text);
              if (n === null || (n !== undefined && n <= 0))
                setError({ operation: 'updateChart', message: `"${text}" is not a unit.` });
              else updateAxisAppearance({ [which]: n });
            }}
          />
          {resetButton(
            `${name} ${label.toLowerCase()}`,
            axisAppearance?.[which] === undefined,
            () => updateAxisAppearance({ [which]: undefined }),
          )}
        </div>
      </Row>
    );
    const other = key === 'horizontalAxis' ? 'Vertical' : 'Horizontal';
    return (
      <>
        <Check
          label="Display axis"
          checked={!options.hidden}
          onChange={(visible) => setAxis(key, { hidden: !visible })}
        />
        {canSetGap && key === (bar ? 'verticalAxis' : 'horizontalAxis') ? gap(true) : null}
        {values ? (
          <>
            <span className="chart-label">Bounds</span>
            {bound('min', 'Minimum')}
            {bound('max', 'Maximum')}
            <span className="chart-label">Units</span>
            {unit('majorUnit', 'Major Units')}
            {unit('minorUnit', 'Minor Units')}
          </>
        ) : null}
        <span className="chart-label">Tick Marks</span>
        <Row label="Major type">
          <Select
            label={`${name} major tick marks`}
            value={
              axisAppearance?.majorTicks ?? (options.gridlines?.majorTicks ? 'outside' : 'none')
            }
            options={TICK_POSITIONS}
            onChange={(majorTicks) => updateAxisAppearance({ majorTicks })}
          />
        </Row>
        <Row label="Minor type">
          <Select
            label={`${name} minor tick marks`}
            value={
              axisAppearance?.minorTicks ?? (options.gridlines?.minorTicks ? 'outside' : 'none')
            }
            options={TICK_POSITIONS}
            onChange={(minorTicks) => updateAxisAppearance({ minorTicks })}
          />
        </Row>
        <div className="chart-checks">
          <Check
            label={values ? 'Values in reverse order' : 'Categories in reverse order'}
            checked={options.reverse === true}
            onChange={(reverse) => setAxis(key, { reverse })}
          />
          {values ? (
            <Check
              label="Logarithmic scale"
              checked={options.logScale === true}
              onChange={(logScale) => setAxis(key, { logScale })}
            />
          ) : null}
        </div>
        <Row label={`${other} axis crosses`}>
          <Field
            label={`${other} axis crosses`}
            value={axisAppearance?.crossesAt === undefined ? '' : String(axisAppearance.crossesAt)}
            placeholder="Automatic"
            onCommit={(text) => {
              const n = numberOf(text);
              if (n === null)
                setError({ operation: 'updateChart', message: `"${text}" is not a number.` });
              else updateAxisAppearance({ crossesAt: n });
            }}
          />
        </Row>
        <span className="chart-label">Labels</span>
        <Row label="Label Position">
          <Select
            label={`${name} label position`}
            value={options.hideLabels ? 'none' : 'nextTo'}
            options={[
              ['nextTo', 'Next to Axis'],
              ['none', 'None'],
            ]}
            onChange={(position) => setAxis(key, { hideLabels: position === 'none' })}
          />
        </Row>
        {values ? (
          <FormatPicker
            label={`${name} number format`}
            value={options.format}
            onChange={(format) => setAxis(key, { format })}
          />
        ) : null}
        <TextFormatting
          label={name}
          text={axisAppearance?.text}
          defaultSize={11}
          set={(text) => updateAxisAppearance({ text })}
        />
      </>
    );
  };

  function seriesControls(at: number, legacy = false) {
    const current = spec.series[at];
    if (!current) return null;
    const seriesKind: SeriesKind | 'point' =
      spec.kind === 'combo'
        ? (current?.kind ?? (at === 0 ? 'column' : 'line'))
        : spec.kind === 'scatter'
          ? 'point'
          : spec.kind === 'line' || spec.kind === 'area'
            ? spec.kind
            : 'column';

    const setSeriesField = (patch: Patch<ChartSeries>) =>
      update({
        ...spec,
        series: spec.series.map((s, i) =>
          i === at ? trimmed<ChartSeries>({ ...s, ...patch }) : s,
        ),
      });
    const labels = current?.dataLabels;
    const setLabels = (patch: Patch<DataLabels>) =>
      setSeriesField({ dataLabels: trimmed<DataLabels>({ ...labels, ...patch }) });
    const trend = current?.trendline;
    const setTrend = (patch: Patch<Trendline>) =>
      setSeriesField({ trendline: trimmed<Trendline>({ kind: 'linear', ...trend, ...patch }) });

    // Excel's first position for a new series' labels: on a bar's end (its middle when bars
    // stack), and right of a point.
    const excelPosition: LabelPosition =
      seriesKind !== 'column'
        ? 'right'
        : (spec.stacking ?? 'none') === 'none'
          ? 'outsideEnd'
          : 'center';
    const showLabels = (on: boolean) =>
      setSeriesField({
        dataLabels: on ? { position: legacy ? 'auto' : excelPosition } : undefined,
      });
    const showTrend = (on: boolean) =>
      setSeriesField({ trendline: on ? { kind: 'linear' } : undefined });
    const labelsBody = labels ? (
      <>
        <Row label={legacy ? 'Position' : 'Label Position'}>
          <Select<LabelPosition>
            label="Data label position"
            value={
              legacy || (labels.position ?? 'auto') !== 'auto'
                ? (labels.position ?? 'auto')
                : excelPosition
            }
            options={
              legacy
                ? seriesKind === 'column'
                  ? BAR_POSITIONS
                  : POINT_POSITIONS
                : seriesKind === 'column'
                  ? EXCEL_BAR_POSITIONS
                  : EXCEL_POINT_POSITIONS
            }
            onChange={(position) => setLabels({ position })}
          />
        </Row>
        <FormatPicker
          label="Data label number format"
          value={labels.format}
          onChange={(format) => setLabels({ format })}
        />
        <TextFormatting
          label="Data label"
          text={labels.text ?? (labels.color ? { color: labels.color } : undefined)}
          defaultSize={11}
          set={(text) => setLabels({ text, color: undefined })}
        />
      </>
    ) : null;
    const trendBody = trend ? (
      <>
        <Row label="Type">
          <Select<TrendlineKind>
            label="Trendline type"
            value={trend.kind}
            options={TRENDS}
            onChange={(kind) => setTrend({ kind })}
          />
        </Row>
        {trend.kind === 'polynomial' ? (
          <Row label="Polynomial degree">
            <Select
              label="Polynomial degree"
              value={String(trend.degree ?? 2)}
              options={counts(2, 10)}
              onChange={(d) => setTrend({ degree: d === '2' ? undefined : Number(d) })}
            />
          </Row>
        ) : null}
        {trend.kind === 'movingAverage' ? (
          <Row label="Average of">
            <Select
              label="Average of"
              value={String(trend.period ?? 2)}
              options={counts(2, 10)}
              onChange={(p) => setTrend({ period: p === '2' ? undefined : Number(p) })}
            />
          </Row>
        ) : null}
        <Row label="Trendline color">
          <ColorButton
            label="Trendline color"
            value={trend.color}
            onPick={(color) => setTrend({ color: color ?? undefined })}
          />
        </Row>
        <Row label="Line thickness">
          <Select
            label="Trendline thickness"
            value={String(trend.width ?? 2)}
            options={pixels([1, 2, 4, 8])}
            onChange={(w) => setTrend({ width: w === '2' ? undefined : Number(w) })}
          />
        </Row>
      </>
    ) : null;

    return (
      <Section key={at} title={legacy ? 'Series' : `Series "${nameOf(at)}"`}>
        {legacy ? (
          <Select
            label="Series to customize"
            value={String(at)}
            options={spec.series.map((_, i) => [String(i), nameOf(i)] as const)}
            onChange={(v) => setSeries(Number(v))}
          />
        ) : null}
        <Row label={legacy ? 'Series name' : 'Series Name'}>
          <Field
            label={legacy ? 'Series name' : 'Series Name'}
            value={current.name ?? (legacy ? '' : nameOf(at))}
            placeholder={nameOf(at)}
            onCommit={(value) => setSeriesField({ name: value.trim() || undefined })}
          />
        </Row>
        {legacy ? (
          <>
            <Row label="Series outline">
              <ColorButton
                label="Series outline"
                value={current.outline}
                onPick={(color) => setSeriesField({ outline: color ?? undefined })}
              />
            </Row>
            <Row label="Color">
              <ColorButton
                label="Series color"
                value={current.color ?? seriesColor(spec, at)}
                onPick={(color) => setSeriesField({ color: color ?? undefined })}
              />
            </Row>
          </>
        ) : (
          <div className="chart-format-colors">
            <ColorButton
              label="Fill"
              icon="fill-color"
              value={current.color ?? seriesColor(spec, at)}
              onPick={(color) => setSeriesField({ color: color ?? undefined })}
            />
            <ColorButton
              label="Outline"
              icon="border-color"
              value={current.outline}
              resetLabel="No Outline"
              onPick={(color) => setSeriesField({ outline: color ?? undefined })}
            />
          </div>
        )}
        {spec.kind === 'combo' ? (
          <Row label="Type">
            <Select<SeriesKind>
              label="Series type"
              value={current.kind ?? (at === 0 ? 'column' : 'line')}
              options={[
                ['column', 'Column'],
                ['line', 'Line'],
                ['area', 'Area'],
              ]}
              onChange={(kind) => setSeriesField({ kind })}
            />
          </Row>
        ) : null}
        {rightAxisChart ? (
          <Row label="Axis">
            <Select
              label="Axis"
              value={current.rightAxis ? 'right' : 'left'}
              options={[
                ['left', 'Left axis'],
                ['right', 'Right axis'],
              ]}
              onChange={(side) => setSeriesField({ rightAxis: side === 'right' })}
            />
          </Row>
        ) : null}
        {seriesKind === 'line' || seriesKind === 'area' ? (
          <Row label="Line thickness">
            <Select
              label="Line thickness"
              value={String(current.lineWidth ?? 2)}
              options={pixels([0, 1, 2, 4, 8])}
              onChange={(w) => setSeriesField({ lineWidth: w === '2' ? undefined : Number(w) })}
            />
          </Row>
        ) : null}
        {seriesKind !== 'column' ? (
          <>
            <Row label="Point size">
              <Select
                label="Point size"
                value={String(current.pointSize ?? (seriesKind === 'point' ? 7 : 0))}
                options={pixels([0, 2, 5, 7, 10, 14, 18, 24], 'None')}
                onChange={(size) => setSeriesField({ pointSize: Number(size) })}
              />
            </Row>
            <Row label="Point shape">
              <Select<PointShape>
                label="Point shape"
                value={current.pointShape ?? 'circle'}
                options={SHAPES}
                onChange={(shape) =>
                  setSeriesField({ pointShape: shape === 'circle' ? undefined : shape })
                }
              />
            </Row>
          </>
        ) : null}
        {legacy ? (
          <>
            <div className="chart-checks">
              <Check label="Data labels" checked={labels !== undefined} onChange={showLabels} />
            </div>
            {labelsBody}
            <div className="chart-checks">
              <Check label="Trendline" checked={trend !== undefined} onChange={showTrend} />
            </div>
            {trendBody}
          </>
        ) : (
          <>
            <Section
              title="Data Labels"
              toggle={{ checked: labels !== undefined, onChange: showLabels }}
            >
              {labelsBody}
            </Section>
            <Section
              title="Trendline 1"
              toggle={{ checked: trend !== undefined, onChange: showTrend }}
            >
              {trendBody}
            </Section>
          </>
        )}
      </Section>
    );
  }

  const grid = axisOf(gridAxis).gridlines ?? {};
  const gridAxes: [AxisKey, string][] = [
    ['verticalAxis', hasRight ? 'Left vertical axis' : 'Vertical axis'],
    ...(hasRight ? [['rightVerticalAxis', 'Right vertical axis'] as [AxisKey, string]] : []),
    ['horizontalAxis', 'Horizontal axis'],
  ];

  const style = (
    <Section title="Chart style">
      <Row label="Background color">
        <ColorButton
          label="Background color"
          value={spec.background}
          onPick={(color) => set('background', color ?? undefined)}
        />
      </Row>
      <Row label="Font">
        <Select
          label="Font"
          value={spec.font ?? ''}
          options={[['', 'Default (Calibri)'], ...FONTS.map((f) => [f, f] as const)]}
          onChange={(font) => set('font', font === '' ? undefined : font)}
        />
      </Row>
      <Row label="Chart border color">
        <ColorButton
          label="Chart border color"
          value={spec.border}
          resetLabel="None"
          onPick={(color) => set('border', color ?? undefined)}
        />
      </Row>
      {!pie && !ribbon && (
        <div className="chart-checks">
          <Check
            label="Data Table"
            checked={hasDataTable(spec)}
            onChange={(show) => update(withDataTable(spec, show))}
          />
        </div>
      )}
      {canSetGap && !ribbon ? gap(false) : null}
    </Section>
  );
  if (ribbon)
    return (
      <div className="chart-excel-format">
        <Section
          title="Chart Title"
          initiallyOpen={editingTitle}
          toggle={{
            checked: showTitle,
            onChange: (on) => {
              const position = titlePosition(spec);
              if (position !== 'none') lastTitle.current = position;
              update({
                ...spec,
                title: spec.title || 'Chart Title',
                appearance: { ...appearance, titlePosition: on ? lastTitle.current : 'none' },
              });
            },
          }}
        >
          <Row label="Chart Title">
            <Field
              label="Chart Title text"
              value={spec.title ?? ''}
              onCommit={(value) => set('title', value.trim() || undefined)}
            />
          </Row>
          <Row label="Title Position">
            <Select
              label="Chart title position"
              value={titlePosition(spec)}
              options={[
                ['above', 'Above'],
                ['overlay', 'Overlay'],
                ['none', 'None'],
              ]}
              onChange={(position) =>
                update({
                  ...spec,
                  title: spec.title || 'Chart Title',
                  appearance: { ...appearance, titlePosition: position },
                })
              }
            />
          </Row>
          <TextFormatting
            label="Chart title"
            text={appearance.titleText}
            defaultSize={17}
            set={(titleText) => setAppearance({ titleText })}
          />
        </Section>
        <Section
          title="Legend"
          toggle={{
            checked: showLegend,
            onChange: (on) => {
              if (spec.legend && spec.legend !== 'none') lastLegend.current = spec.legend;
              set('legend', on ? lastLegend.current : 'none');
            },
          }}
        >
          <Row label="Position">
            <Select
              label="Legend position"
              value={spec.legend ?? 'bottom'}
              options={LEGENDS}
              onChange={(legend) => set('legend', legend)}
            />
          </Row>
          <TextFormatting
            label="Legend"
            text={appearance.legendText}
            defaultSize={12}
            set={(legendText) => setAppearance({ legendText })}
          />
        </Section>
        {pie ? null : (
          <>
            <Section title="Horizontal Axis">
              {excelAxis('horizontalAxis', 'Horizontal axis')}
            </Section>
            <Section title="Vertical Axis">{excelAxis('verticalAxis', 'Vertical axis')}</Section>
            {hasRight ? (
              <Section title="Secondary Vertical Axis">
                {excelAxis('rightVerticalAxis', 'Secondary vertical axis')}
              </Section>
            ) : null}
          </>
        )}
        {spec.series.map((_, index) => seriesControls(index))}
        {!pie ? (
          <Section
            title="Data Table"
            toggle={{
              checked: hasDataTable(spec),
              onChange: (on) => update(withDataTable(spec, on)),
            }}
          />
        ) : null}
        {style}
      </div>
    );

  return (
    <>
      {style}
      {pie ? (
        <Section title="Pie chart">
          <Row label="Donut hole">
            <Select
              label="Donut hole"
              value={String(spec.hole ?? (spec.kind === 'doughnut' ? 50 : 0))}
              options={HOLES}
              onChange={(hole) => set('hole', Number(hole))}
            />
          </Row>
          <Row label="Slice label">
            <Select<PieLabel>
              label="Slice label"
              value={spec.pieLabel ?? 'percent'}
              options={PIE_LABELS}
              onChange={(pieLabel) =>
                set('pieLabel', pieLabel === 'percent' ? undefined : pieLabel)
              }
            />
          </Row>
        </Section>
      ) : null}
      <Section title="Chart & axis titles" initiallyOpen={editingTitle}>
        <Select label="Title type" value={title} options={TITLES} onChange={setTitle} />
        <Row label="Title text">
          <Field
            label="Title text"
            value={spec[title] ?? ''}
            onCommit={(input) => set(title, input.trim() === '' ? undefined : input)}
          />
        </Row>
        {title === 'title' && (
          <>
            <Row label="Title position">
              <Select
                label="Chart title position"
                value={titlePosition(spec)}
                options={[
                  ['none', 'None'],
                  ['above', 'Above'],
                  ['overlay', 'Overlay'],
                ]}
                onChange={(position) => setAppearance({ titlePosition: position })}
              />
            </Row>
            <TextFormatting
              label="Chart title"
              text={appearance.titleText}
              defaultSize={17}
              set={(titleText) => setAppearance({ titleText })}
            />
          </>
        )}
      </Section>
      {seriesControls(selectedSeries, true)}

      <Section title="Legend">
        <Row label="Position">
          <Select
            label="Legend position"
            value={spec.legend ?? 'auto'}
            options={LEGENDS}
            onChange={(legend) => update({ ...spec, legend })}
          />
        </Row>
        <TextFormatting
          label="Legend"
          text={appearance.legendText}
          defaultSize={12}
          set={(legendText) => setAppearance({ legendText })}
        />
      </Section>
      {pie ? null : (
        <>
          <Section title="Horizontal axis">
            {axisControls('horizontalAxis', 'Horizontal axis')}
          </Section>
          <Section title="Vertical axis">
            {hasRight ? (
              <Select
                label="Vertical axis to customize"
                value={vertical}
                options={[
                  ['verticalAxis', 'Left vertical axis'],
                  ['rightVerticalAxis', 'Right vertical axis'],
                ]}
                onChange={setVertical}
              />
            ) : null}
            {axisControls(hasRight ? vertical : 'verticalAxis', 'Vertical axis')}
          </Section>
          <Section title="Gridlines and ticks">
            <Select
              label="Gridlines of"
              value={gridAxis}
              options={gridAxes}
              onChange={setGridAxis}
            />
            <div className="chart-checks">
              <Check
                label="Major gridlines"
                checked={grid.major ?? ofValues(gridAxis)}
                onChange={(major) =>
                  setGrid(gridAxis, { major: major === ofValues(gridAxis) ? undefined : major })
                }
              />
            </div>
            <Row label="Major gridline color">
              <ColorButton
                label="Major gridline color"
                value={grid.majorColor}
                onPick={(color) => setGrid(gridAxis, { majorColor: color ?? undefined })}
              />
            </Row>
            <div className="chart-checks">
              <Check
                label="Minor gridlines"
                checked={grid.minor === true}
                onChange={(minor) => setGrid(gridAxis, { minor })}
              />
            </div>
            <Row label="Minor gridline color">
              <ColorButton
                label="Minor gridline color"
                value={grid.minorColor}
                onPick={(color) => setGrid(gridAxis, { minorColor: color ?? undefined })}
              />
            </Row>
            <Row label="Minor gridline count">
              <Select
                label="Minor gridline count"
                value={String(grid.minorCount ?? 1)}
                options={counts(1, 10)}
                onChange={(n) =>
                  setGrid(gridAxis, { minorCount: n === '1' ? undefined : Number(n) })
                }
              />
            </Row>
            <div className="chart-checks">
              <Check
                label="Major ticks"
                checked={grid.majorTicks === true}
                onChange={(majorTicks) => setGrid(gridAxis, { majorTicks })}
              />
              <Check
                label="Minor ticks"
                checked={grid.minorTicks === true}
                onChange={(minorTicks) => setGrid(gridAxis, { minorTicks })}
              />
            </div>
          </Section>
        </>
      )}
    </>
  );
}
