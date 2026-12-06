// Charts with axes (column, bar, line, area, scatter and combo), drawn as the spec's Customize
// options say: each axis's ends, scale, labels' format, order and labels; gridlines and ticks;
// each series' line, points, data labels and trendline.

import type {
  AxisOptions,
  ChartData,
  ChartSeries,
  ChartSpec,
  LabelPosition,
  NumberFormat,
} from '@usual-office/core/sheets';
import type { ReactNode } from 'react';

import {
  AXIS,
  fit,
  formatValue,
  GRID,
  INK,
  isNumber,
  kindOf,
  MINOR_GRID,
  MUTED,
  type PlotProps,
  seriesColor,
  seriesName,
  shapePath,
  textWidth,
  svgText,
} from './look.ts';
import { type AxisScale, lineStartsAtZero, project, tickCount, valueScale } from './scale.ts';
import { trendPoints } from './trend.ts';

type Stack = { from: number; to: number };

const NO_OPTIONS: AxisOptions = {};
const PERCENT: NumberFormat = { kind: 'percent', pattern: '0%' };

/** Each series' bar or band per point: from where to where on its axis. */
function stacks(spec: ChartSpec, data: ChartData, members: number[]): (Stack | null)[][] {
  const stacking =
    spec.kind === 'combo' || spec.kind === 'scatter' ? 'none' : (spec.stacking ?? 'none');
  const points = data.labels.length;
  const out: (Stack | null)[][] = data.series.map(() => Array<Stack | null>(points).fill(null));
  if (stacking === 'none') {
    for (const s of members) {
      data.series[s]?.values.forEach((v, p) => {
        const row = out[s];
        if (row && isNumber(v)) row[p] = { from: 0, to: v };
      });
    }
    return out;
  }
  for (let p = 0; p < points; p++) {
    let up = 0;
    let down = 0;
    const total = members.reduce((sum, s) => sum + Math.abs(data.series[s]?.values[p] ?? 0), 0);
    for (const s of members) {
      const raw = data.series[s]?.values[p];
      const row = out[s];
      if (!isNumber(raw) || row === undefined) continue;
      const v = stacking === 'percent' ? (total === 0 ? 0 : raw / total) : raw;
      if (v >= 0) {
        row[p] = { from: up, to: up + v };
        up += v;
      } else {
        row[p] = { from: down, to: down + v };
        down += v;
      }
    }
  }
  return out;
}

/** The lowest and highest ends of the bars (or bands) of some series. */
function rangeOf(members: number[], st: (Stack | null)[][]) {
  let lo = Infinity;
  let hi = -Infinity;
  for (const s of members)
    for (const v of st[s] ?? []) {
      if (v === null) continue;
      lo = Math.min(lo, v.from, v.to);
      hi = Math.max(hi, v.from, v.to);
    }
  return [lo, hi] as const;
}

const firstOf = (members: number[]) => members[0] ?? 0;

function tickWidth(scale: AxisScale, format: NumberFormat | undefined) {
  return Math.max(0, ...scale.ticks.map((t) => textWidth(formatValue(t, format), 11)));
}

/** How many minor ticks an axis has between two major ones: none unless it draws them. */
function minorOf(options: AxisOptions) {
  const g = options.gridlines;
  return g?.minor ||
    g?.minorTicks ||
    (options.appearance?.minorTicks && options.appearance?.minorTicks !== 'none')
    ? (g?.minorCount ?? 1)
    : 0;
}

/** Lines across the plot at positions along an axis. */
function lines(
  key: string,
  at: number[],
  vertical: boolean,
  plot: { left: number; top: number; right: number; bottom: number },
  color: string,
) {
  return (
    <g key={key} stroke={color} strokeWidth={1}>
      {at.map((p, i) =>
        vertical ? (
          <line key={i} x1={p} x2={p} y1={plot.top} y2={plot.bottom} />
        ) : (
          <line key={i} x1={plot.left} x2={plot.right} y1={p} y2={p} />
        ),
      )}
    </g>
  );
}

/** Tick marks outside the plot, from an edge, `length` long (negative: to the left or up). */
function ticks(
  key: string,
  at: number[],
  vertical: boolean,
  edge: number,
  length: number,
  position: NonNullable<AxisOptions['appearance']>['majorTicks'] = 'outside',
) {
  if (position === 'none') return null;
  const from = position === 'inside' || position === 'cross' ? edge - length : edge;
  const to = position === 'inside' ? edge : edge + length;
  return (
    <g key={key} stroke={AXIS} strokeWidth={1}>
      {at.map((p, i) =>
        vertical ? (
          <line key={i} x1={p} x2={p} y1={from} y2={to} />
        ) : (
          <line key={i} x1={from} x2={to} y1={p} y2={p} />
        ),
      )}
    </g>
  );
}

// A text's y is its baseline: text below a point is placed 13 pixels lower.
const above = (at: number) => at - 5;
const below = (at: number) => at + 13;

/** Where a data label goes for a bar from `base` to `end` along its axis, and how it is set. */
function barLabel(position: LabelPosition, base: number, end: number, horizontal: boolean) {
  // +1 when the bar grows right (or down, on screen).
  const dir = end >= base ? 1 : -1;
  const mid = (base + end) / 2;
  if (horizontal) {
    const away = (at: number, out: boolean) => ({
      at: at + (out ? dir : -dir) * 5,
      anchor: (out ? dir : -dir) > 0 ? ('start' as const) : ('end' as const),
    });
    switch (position) {
      case 'center':
        return { at: mid, anchor: 'middle' as const, inside: true };
      case 'insideEnd':
        return { ...away(end, false), inside: true };
      case 'insideBase':
        return { ...away(base, true), inside: true };
      default:
        return { ...away(end, true), inside: false };
    }
  }
  switch (position) {
    case 'center':
      return { at: mid + 4, anchor: 'middle' as const, inside: true };
    case 'insideEnd':
      return { at: dir < 0 ? below(end) : above(end), anchor: 'middle' as const, inside: true };
    case 'insideBase':
      return { at: dir < 0 ? above(base) : below(base), anchor: 'middle' as const, inside: true };
    default:
      return { at: dir < 0 ? above(end) : below(end), anchor: 'middle' as const, inside: false };
  }
}

/** Where a data label goes for a point. */
function pointLabel(position: LabelPosition, x: number, y: number) {
  switch (position) {
    case 'below':
      return { x, y: y + 16, anchor: 'middle' as const };
    case 'left':
      return { x: x - 8, y: y + 4, anchor: 'end' as const };
    case 'right':
      return { x: x + 8, y: y + 4, anchor: 'start' as const };
    case 'center':
      return { x, y: y + 4, anchor: 'middle' as const };
    default:
      return { x, y: y - 9, anchor: 'middle' as const };
  }
}

function displayAxis(options: AxisOptions = NO_OPTIONS): AxisOptions {
  return options.hidden
    ? {
        ...options,
        hideLabels: true,
        gridlines: { ...options.gridlines, majorTicks: false, minorTicks: false },
      }
    : options;
}

export function Axes({ spec, data, formats, box, labels, hover, onHover, id }: PlotProps) {
  const grid: ReactNode[] = [];
  const marks: ReactNode[] = [];
  const over: ReactNode[] = [];
  const plot = { ...box };
  const bar = spec.kind === 'bar';
  const scatter = spec.kind === 'scatter';
  const stacking = spec.kind === 'combo' || scatter ? 'none' : (spec.stacking ?? 'none');
  const percent = stacking === 'percent';
  const h = displayAxis(spec.horizontalAxis);
  const v = displayAxis(spec.verticalAxis);
  const r = displayAxis(spec.rightVerticalAxis);
  // The axis of values and the axis of labels (a scatter chart's x is a value axis too).
  const valueOptions = bar ? h : v;
  const labelOptions = bar ? v : h;
  const hasRight = !bar && !scatter && data.series.some((s) => s.rightAxis);
  const all = data.series.map((_, i) => i);
  const leftMembers = all.filter((i) => !(hasRight && data.series[i]?.rightAxis));
  const rightMembers = hasRight ? all.filter((i) => data.series[i]?.rightAxis) : [];

  if (spec.xAxisTitle) {
    over.push(
      <text
        key="x-title"
        x={(plot.left + plot.right) / 2}
        y={plot.bottom - 2}
        textAnchor="middle"
        fontSize={12}
        fill={INK}
      >
        {spec.xAxisTitle}
      </text>,
    );
    plot.bottom -= 22;
  }
  if (spec.yAxisTitle) {
    const y = (plot.top + plot.bottom) / 2;
    over.push(
      <text
        key="y-title"
        x={plot.left + 10}
        y={y}
        textAnchor="middle"
        fontSize={12}
        fill={INK}
        transform={`rotate(-90 ${plot.left + 10} ${y})`}
      >
        {spec.yAxisTitle}
      </text>,
    );
    plot.left += 22;
  }

  const kinds = data.series.map((_, i) => kindOf(spec, data, i));
  const columnSeries = kinds.flatMap((k, i) => (k === 'column' ? [i] : []));
  const leftStacks = stacks(spec, data, leftMembers);
  const rightStacks = stacks(spec, data, rightMembers);
  const valueLength = bar ? plot.right - plot.left : plot.bottom - plot.top - 20;
  const scaleOf = (members: number[], st: (Stack | null)[][], options: AxisOptions) => {
    const [lo, hi] = rangeOf(members, st);
    const [low, high] = lo === Infinity ? [0, 1] : [lo, hi];
    const zero =
      percent ||
      stacking !== 'none' ||
      members.some((s) => kinds[s] === 'column' || kinds[s] === 'area') ||
      lineStartsAtZero(low, high);
    return valueScale(low, high, {
      count: tickCount(valueLength),
      zero,
      min: options.min,
      max: options.max,
      log: options.logScale === true && !percent,
      minorCount: minorOf(options),
      majorUnit: options.appearance?.majorUnit,
      minorUnit: options.appearance?.minorUnit,
    });
  };
  const left = scaleOf(leftMembers, leftStacks, valueOptions);
  const right = hasRight ? scaleOf(rightMembers, rightStacks, r) : undefined;
  const leftFormat =
    valueOptions.format ?? (percent ? PERCENT : formats.series[firstOf(leftMembers)]);
  const rightFormat = r.format ?? (percent ? PERCENT : formats.series[firstOf(rightMembers)]);
  const xs = data.x.filter(isNumber);
  const xScale = scatter
    ? valueScale(xs.length ? Math.min(...xs) : 0, xs.length ? Math.max(...xs) : 1, {
        count: tickCount(plot.right - plot.left),
        zero: false,
        min: h.min,
        max: h.max,
        log: h.logScale === true,
        minorCount: minorOf(h),
        majorUnit: h.appearance?.majorUnit,
        minorUnit: h.appearance?.minorUnit,
      })
    : undefined;
  const xFormat = h.format ?? formats.labels;

  const points = labels.length;
  if (bar) {
    const labelWidth = v.hideLabels
      ? 4
      : Math.min(
          (plot.right - plot.left) / 3,
          Math.max(0, ...labels.map((l) => textWidth(l, 11))) + 8,
        );
    plot.left += labelWidth;
    plot.bottom -= h.hideLabels ? 6 : 18;
    plot.right -= h.hideLabels ? 0 : tickWidth(left, leftFormat) / 2;
  } else {
    plot.left += v.hideLabels ? 4 : tickWidth(left, leftFormat) + 8;
    if (right) plot.right -= r.hideLabels ? 4 : tickWidth(right, rightFormat) + 8;
    else if (xScale && !h.hideLabels) plot.right -= tickWidth(xScale, xFormat) / 2;
    plot.bottom -= h.hideLabels ? 6 : 20;
  }
  plot.top += 6;
  if (plot.right - plot.left < 10 || plot.bottom - plot.top < 10) return <g>{over}</g>;

  const plotW = plot.right - plot.left;
  const plotH = plot.bottom - plot.top;
  // Each axis drawn from its minimum, or from its maximum when reversed.
  const along = (scale: AxisScale, reverse: boolean | undefined, horizontal: boolean) => {
    const [a, b] = horizontal ? [plot.left, plot.right] : [plot.bottom, plot.top];
    return reverse ? project(scale, b, a) : project(scale, a, b);
  };
  const valueAt = along(left, valueOptions.reverse, bar);
  const rightAt = right ? along(right, r.reverse, false) : undefined;
  const xAt = xScale ? along(xScale, h.reverse, true) : undefined;
  const band = (bar ? plotH : plotW) / Math.max(1, points);
  // A label's place along its axis (a fraction between labels for a trendline).
  const centerOf = (p: number) =>
    (bar ? plot.top : plot.left) + band * ((labelOptions.reverse ? points - 1 - p : p) + 0.5);

  // Gridlines, under the marks.
  const g = valueOptions.gridlines;
  if (g?.minor)
    grid.push(lines('minor', left.minor.map(valueAt), bar, plot, g.minorColor ?? MINOR_GRID));
  if (g?.major ?? true)
    grid.push(lines('major', left.ticks.map(valueAt), bar, plot, g?.majorColor ?? GRID));
  if (right && rightAt) {
    const rg = r.gridlines;
    if (rg?.minor)
      grid.push(
        lines('r-minor', right.minor.map(rightAt), false, plot, rg.minorColor ?? MINOR_GRID),
      );
    if (rg?.major)
      grid.push(lines('r-major', right.ticks.map(rightAt), false, plot, rg.majorColor ?? GRID));
  }
  const lg = labelOptions.gridlines;
  if (xScale && xAt) {
    if (lg?.minor)
      grid.push(lines('x-minor', xScale.minor.map(xAt), true, plot, lg.minorColor ?? MINOR_GRID));
    if (lg?.major ?? true)
      grid.push(lines('x-major', xScale.ticks.map(xAt), true, plot, lg?.majorColor ?? GRID));
  } else if (lg?.major) {
    const centers = labels.map((_, p) => centerOf(p));
    grid.push(lines('label-major', centers, !bar, plot, lg.majorColor ?? GRID));
  }

  // Value labels and tick marks.
  const valueTexts = (
    scale: AxisScale,
    at: (n: number) => number,
    format: NumberFormat | undefined,
    side: 'left' | 'right' | 'bottom',
  ) =>
    scale.ticks.map((t) => {
      const p = at(t);
      const text = formatValue(t, format);
      if (side === 'bottom')
        return (
          <text key={t} x={p} y={plot.bottom + 15} textAnchor="middle">
            {text}
          </text>
        );
      return (
        <text
          key={t}
          x={side === 'left' ? plot.left - 8 : plot.right + 8}
          y={p + 4}
          textAnchor={side === 'left' ? 'end' : 'start'}
        >
          {text}
        </text>
      );
    });
  const axisTicks = (
    key: string,
    options: AxisOptions,
    scale: AxisScale,
    at: (n: number) => number,
    side: 'left' | 'right' | 'bottom',
  ) => {
    const gl = options.gridlines;
    const [edge, dir, vertical] =
      side === 'bottom'
        ? [plot.bottom, 1, true]
        : side === 'left'
          ? [plot.left, -1, false]
          : [plot.right, 1, false];
    if (options.appearance?.majorTicks || gl?.majorTicks)
      over.push(
        ticks(
          `${key}-ticks`,
          scale.ticks.map(at),
          vertical,
          edge,
          dir * 5,
          options.appearance?.majorTicks,
        ),
      );
    if (options.appearance?.minorTicks || gl?.minorTicks)
      over.push(
        ticks(
          `${key}-minor-ticks`,
          scale.minor.map(at),
          vertical,
          edge,
          dir * 3,
          options.appearance?.minorTicks,
        ),
      );
  };
  const valueSide = bar ? 'bottom' : 'left';
  if (!valueOptions.hideLabels)
    over.push(
      <g key="values" {...svgText(valueOptions.appearance?.text, 11, MUTED)}>
        {valueTexts(left, valueAt, leftFormat, valueSide)}
      </g>,
    );
  axisTicks('values', valueOptions, left, valueAt, valueSide);
  if (right && rightAt) {
    if (!r.hideLabels)
      over.push(
        <g key="right-values" {...svgText(r.appearance?.text, 11, MUTED)}>
          {valueTexts(right, rightAt, rightFormat, 'right')}
        </g>,
      );
    axisTicks('right', r, right, rightAt, 'right');
  }
  if (xScale && xAt) {
    if (!h.hideLabels)
      over.push(
        <g key="x-values" {...svgText(h.appearance?.text, 11, MUTED)}>
          {valueTexts(xScale, xAt, xFormat, 'bottom')}
        </g>,
      );
    axisTicks('x', h, xScale, xAt, 'bottom');
  } else {
    // Labels, every one that fits.
    const widest = Math.max(0, ...labels.map((l) => textWidth(l, 11)));
    const every = bar
      ? Math.max(1, Math.ceil(14 / band))
      : Math.max(1, Math.ceil((widest + 8) / band));
    const room = bar ? plot.left - box.left - 8 - (spec.yAxisTitle ? 22 : 0) : band * every - 4;
    if (!labelOptions.hideLabels)
      over.push(
        <g key="labels" {...svgText(labelOptions.appearance?.text, 11, MUTED)}>
          {labels.map((label, p) =>
            p % every !== 0 ? null : bar ? (
              <text key={p} x={plot.left - 8} y={centerOf(p) + 4} textAnchor="end">
                {fit(label, room, 11)}
              </text>
            ) : (
              <text key={p} x={centerOf(p)} y={plot.bottom + 15} textAnchor="middle">
                {fit(label, room, 11)}
              </text>
            ),
          )}
        </g>,
      );
    const gl = labelOptions.gridlines;
    const centers = labels.map((_, p) => centerOf(p));
    if (gl?.majorTicks || labelOptions.appearance?.majorTicks) {
      over.push(
        bar
          ? ticks('label-ticks', centers, false, plot.left, -5, labelOptions.appearance?.majorTicks)
          : ticks(
              'label-ticks',
              centers,
              true,
              plot.bottom,
              5,
              labelOptions.appearance?.majorTicks,
            ),
      );
    }
    if (gl?.minorTicks || labelOptions.appearance?.minorTicks) {
      const betweenLabels = centers
        .slice(1)
        .map((value, index) => (value + (centers[index] ?? value)) / 2);
      over.push(
        bar
          ? ticks(
              'label-minor',
              betweenLabels,
              false,
              plot.left,
              -3,
              labelOptions.appearance?.minorTicks,
            )
          : ticks(
              'label-minor',
              betweenLabels,
              true,
              plot.bottom,
              3,
              labelOptions.appearance?.minorTicks,
            ),
      );
    }
  }

  // The marks: columns (or bars) first, then areas, lines and points over them.
  const hovering = (s: number, p: number) => hover?.series === s && hover.point === p;
  const name = (s: number, p: number, value: number) =>
    `${scatter ? formatValue(data.x[p] ?? 0, xFormat) : (labels[p] ?? '')}, ${seriesName(data, s)}: ${formatValue(value, formats.series[s])}`;
  const onRight = (s: number) => hasRight && data.series[s]?.rightAxis === true;
  const axisOf = (s: number) => (onRight(s) && rightAt ? rightAt : valueAt);
  const stackOf = (s: number) => (onRight(s) ? rightStacks : leftStacks)[s] ?? [];
  const styleOf = (s: number): ChartSeries | undefined => spec.series[s];
  const labelsOf = (s: number) => styleOf(s)?.dataLabels;
  const labelText = (s: number, value: number) =>
    formatValue(value, labelsOf(s)?.format ?? formats.series[s]);
  const dataLabel = (
    key: string,
    s: number,
    text: string,
    x: number,
    y: number,
    anchor: 'start' | 'middle' | 'end',
    inside: boolean,
  ) => (
    <text
      key={key}
      x={x}
      y={y}
      textAnchor={anchor}
      {...svgText(labelsOf(s)?.text, 11, labelsOf(s)?.color ?? (inside ? '#ffffff' : INK))}
      pointerEvents="none"
    >
      {text}
    </text>
  );

  const slots = stacking === 'none' ? columnSeries.length : 1;
  const gap = spec.appearance?.gapWidth;
  const group = band * (gap === undefined ? (slots > 1 ? 0.75 : 0.6) : 100 / (100 + gap));
  const barSize = group / Math.max(1, slots);
  columnSeries.forEach((s, slot) => {
    const at = axisOf(s);
    const color = seriesColor(spec, s);
    const labelled = labelsOf(s);
    stackOf(s).forEach((st, p) => {
      const value = data.series[s]?.values[p];
      if (st === null || st === undefined || !isNumber(value)) return;
      const start = centerOf(p) - group / 2 + (stacking === 'none' ? slot * barSize : 0);
      const a = at(st.from);
      const b = at(st.to);
      const lo = Math.min(a, b);
      const size = Math.max(Math.abs(b - a), value === 0 ? 0 : 1);
      const [x, y, w, height] = bar
        ? [lo, start, size, Math.max(1, barSize - 1)]
        : [start, lo, Math.max(1, barSize - 1), size];
      marks.push(
        <rect
          key={`c${s}:${p}`}
          x={x}
          y={y}
          width={w}
          height={height}
          fill={color}
          stroke={styleOf(s)?.outline}
          opacity={hover && !hovering(s, p) ? 0.8 : 1}
          role="img"
          aria-label={name(s, p, value)}
          onPointerEnter={() =>
            onHover?.({
              series: s,
              point: p,
              x: bar ? x + w : x + w / 2,
              y: bar ? y + height / 2 : y,
            })
          }
        />,
      );
      if (labelled) {
        const place = barLabel(labelled.position ?? 'auto', a, b, bar);
        const text = labelText(s, value);
        over.push(
          bar
            ? dataLabel(
                `dl${s}:${p}`,
                s,
                text,
                place.at,
                y + height / 2 + 4,
                place.anchor,
                place.inside,
              )
            : dataLabel(`dl${s}:${p}`, s, text, x + w / 2, place.at, place.anchor, place.inside),
        );
      }
    });
  });

  // The baseline (zero, or the axis's end) over the columns: a thin axis.
  const crossing = valueOptions.appearance?.crossesAt ?? (left.log ? left.min : 0);
  const base = valueAt(Math.max(left.min, Math.min(crossing, left.max)));
  if (!labelOptions.hidden)
    over.push(
      bar ? (
        <line key="axis" x1={base} x2={base} y1={plot.top} y2={plot.bottom} stroke={AXIS} />
      ) : (
        <line key="axis" x1={plot.left} x2={plot.right} y1={base} y2={base} stroke={AXIS} />
      ),
    );

  const xOf = (p: number) => (xAt ? xAt(data.x[p] ?? 0) : centerOf(p));
  const crossesAt = labelOptions.appearance?.crossesAt;
  if (crossesAt !== undefined) {
    const category = Math.max(0, Math.min(points - 1, crossesAt - 1));
    const at =
      xScale && xAt
        ? xAt(Math.max(xScale.min, Math.min(crossesAt, xScale.max)))
        : centerOf(category);
    over.push(
      bar ? (
        <line key="other-axis" x1={plot.left} x2={plot.right} y1={at} y2={at} stroke={AXIS} />
      ) : (
        <line key="other-axis" x1={at} x2={at} y1={plot.top} y2={plot.bottom} stroke={AXIS} />
      ),
    );
  }

  data.series.forEach((series, s) => {
    const kind = kinds[s];
    const style = styleOf(s);
    const color = seriesColor(spec, s);
    if (kind !== 'column') {
      const at = axisOf(s);
      const st = stackOf(s);
      const shown = series.values.flatMap((value, p) => {
        if (!isNumber(value)) return [];
        if (xAt && !isNumber(data.x[p])) return [];
        const top = st[p]?.to ?? value;
        return [{ p, v: value, x: xOf(p), y: at(top), base: at(st[p]?.from ?? 0) }];
      });
      const width = style?.lineWidth ?? 2;
      if (kind === 'line' || kind === 'area') {
        // A gap (a cell that is not a number) breaks the line, as in Sheets.
        const runs: (typeof shown)[] = [];
        let last = -2;
        for (const pt of shown) {
          const run = runs.at(-1);
          if (run === undefined || pt.p !== last + 1) runs.push([pt]);
          else run.push(pt);
          last = pt.p;
        }
        runs.forEach((run, i) => {
          const d = run.map((pt, j) => `${j ? 'L' : 'M'}${pt.x} ${pt.y}`).join('');
          if (kind === 'area' && run.length > 0) {
            const back = run
              .toReversed()
              .map((pt) => `L${pt.x} ${pt.base}`)
              .join('');
            marks.push(<path key={`a${s}:${i}`} d={`${d}${back}Z`} fill={color} opacity={0.3} />);
          }
          if (width > 0)
            marks.push(
              <path
                key={`l${s}:${i}`}
                d={d}
                fill="none"
                stroke={style?.outline ?? color}
                strokeWidth={width}
                strokeLinejoin="round"
                strokeLinecap="round"
              />,
            );
        });
      }
      const size = style?.pointSize ?? (kind === 'point' ? 7 : 0);
      const shape = style?.pointShape ?? 'circle';
      for (const pt of shown) {
        const hot = hovering(s, pt.p);
        const drawn =
          size > 0 || hot || shown.length === 1
            ? Math.max(size, hot ? Math.max(8, size + 2) : 7)
            : 0;
        if (drawn > 0)
          marks.push(
            <path
              key={`m${s}:${pt.p}`}
              d={shapePath(shape, pt.x, pt.y, drawn)}
              fill={color}
              stroke={style?.outline ?? (kind === 'point' ? 'none' : '#ffffff')}
              strokeWidth={1.5}
              pointerEvents="none"
            />,
          );
        marks.push(
          <circle
            key={`p${s}:${pt.p}`}
            cx={pt.x}
            cy={pt.y}
            r={Math.max(size / 2 + 2, kind === 'point' ? 5 : 8)}
            fill="transparent"
            role="img"
            aria-label={name(s, pt.p, pt.v)}
            onPointerEnter={() => onHover?.({ series: s, point: pt.p, x: pt.x, y: pt.y })}
          />,
        );
        const labelled = labelsOf(s);
        if (labelled) {
          const place = pointLabel(labelled.position ?? 'auto', pt.x, pt.y);
          over.push(
            dataLabel(
              `dl${s}:${pt.p}`,
              s,
              labelText(s, pt.v),
              place.x,
              place.y,
              place.anchor,
              false,
            ),
          );
        }
      }
    }

    // The trendline: fitted to the series' own values, in the order of its labels (or x).
    const trend = style?.trendline;
    if (trend) {
      const at = axisOf(s);
      const fitted = series.values.flatMap((value, p) => {
        if (!isNumber(value)) return [];
        const x = scatter ? data.x[p] : p + 1;
        return isNumber(x) ? [{ x, y: value }] : [];
      });
      const screen = (x: number, y: number) =>
        bar ? [at(y), centerOf(x - 1)] : xAt ? [xAt(x), at(y)] : [centerOf(x - 1), at(y)];
      const path = trendPoints(trend.kind, fitted, trend)
        .map((pt, i) => {
          const [px, py] = screen(pt.x, pt.y);
          return `${i ? 'L' : 'M'}${px} ${py}`;
        })
        .join('');
      if (path !== '')
        marks.push(
          <path
            key={`t${s}`}
            d={path}
            fill="none"
            stroke={trend.color ?? color}
            strokeWidth={trend.width ?? 2}
            opacity={trend.color ? 1 : 0.6}
            role="img"
            aria-label={`${seriesName(data, s)} trendline`}
          />,
        );
    }
  });

  const clip = `${id}-plot`;
  return (
    <g>
      <defs>
        <clipPath id={clip}>
          <rect x={plot.left - 2} y={plot.top - 6} width={plotW + 4} height={plotH + 8} />
        </clipPath>
      </defs>
      {grid}
      <g clipPath={`url(#${clip})`}>{marks}</g>
      {over}
    </g>
  );
}
