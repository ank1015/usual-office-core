// Native visualizations for the additional chart families in the insert gallery.

import type { Chart, ChartData, HierarchyNode, InsertChartData } from '@usual-office/core/sheets';
import type { ReactNode } from 'react';

import {
  FONT,
  GRID,
  SERIES_COLORS,
  fit,
  formatValue,
  titlePosition,
  svgText,
  MUTED,
} from './look.ts';
import { niceScale, niceStep } from './scale.ts';

/** Excel's gap width for a histogram's bars, in percent of a bar. */
const HISTOGRAM_GAP = 6;

const color = (index: number) => SERIES_COLORS[index % SERIES_COLORS.length] ?? '#4472c4';
const finite = (value: number | null | undefined): value is number =>
  value != null && Number.isFinite(value);

type Plot = { left: number; top: number; width: number; height: number };
type Bars = { label: string; start: number; end: number; color?: string };

function scale(values: number[], top: number, height: number, zero = false) {
  let minimum = zero ? 0 : Infinity;
  let maximum = zero ? 0 : -Infinity;
  for (const value of values) {
    minimum = Math.min(minimum, value);
    maximum = Math.max(maximum, value);
  }
  if (!Number.isFinite(minimum)) minimum = 0;
  if (!Number.isFinite(maximum) || maximum === minimum) maximum = minimum + 1;
  return (value: number) => top + height * (1 - (value - minimum) / (maximum - minimum));
}

function bars(
  data: Bars[],
  plot: Plot,
  line?: readonly number[],
  waterfall = false,
  gap = waterfall ? 0.23 : 0.1,
) {
  const xs = plot.width / Math.max(1, data.length);
  const ends = data.flatMap(({ start, end }) => [start, end]);
  const values = niceScale(Math.min(0, ...ends), Math.max(0, ...ends), 5);
  const y = waterfall
    ? scale([values.min, values.max], plot.top, plot.height)
    : scale(ends, plot.top, plot.height, true);
  return (
    <>
      {waterfall &&
        values.ticks.map((value) => (
          <g key={value}>
            <line
              x1={plot.left}
              x2={plot.left + plot.width}
              y1={y(value)}
              y2={y(value)}
              stroke={GRID}
            />
            <text x={plot.left - 4} y={y(value) + 3} textAnchor="end" fontSize={10} fill={MUTED}>
              {formatValue(value, undefined)}
            </text>
          </g>
        ))}
      <line x1={plot.left} x2={plot.left + plot.width} y1={y(0)} y2={y(0)} stroke="#b5acbf" />
      {data.map(({ label, start, end, color: ink }, index) => (
        <g key={index}>
          <rect
            x={plot.left + xs * (index + gap)}
            y={Math.min(y(start), y(end))}
            width={xs * (1 - 2 * gap)}
            height={Math.max(1, Math.abs(y(start) - y(end)))}
            fill={ink ?? color(0)}
          >
            <title>
              {label}: {waterfall && ink !== color(2) ? end - start : end}
            </title>
          </rect>
          {waterfall && index + 1 < data.length && (
            <line
              data-waterfall-connector=""
              x1={plot.left + xs * (index + 1 - gap)}
              x2={plot.left + xs * (index + 1 + gap)}
              y1={y(end)}
              y2={y(end)}
              stroke="#999"
            />
          )}
          {data.length <= 18 ? (
            <text
              x={plot.left + xs * (index + 0.5)}
              y={plot.top + plot.height + 17}
              textAnchor="middle"
              fontSize={10}
            >
              {label.slice(0, 13)}
            </text>
          ) : null}
        </g>
      ))}
      {line ? (
        <polyline
          stroke={color(2)}
          fill="none"
          strokeWidth={2}
          points={line
            .map(
              (value, index) =>
                `${plot.left + xs * (index + 0.5)},${plot.top + plot.height * (1 - value)}`,
            )
            .join(' ')}
        />
      ) : null}
    </>
  );
}

function bubble(data: ChartData, sizes: (number | undefined)[], plot: Plot) {
  const settle = data.series.flatMap((series, seriesIndex) =>
    series.values.flatMap((value, index) =>
      finite(value)
        ? [
            {
              x: data.x[index] ?? index + 1,
              y: value,
              r: Math.max(0, sizes[index] ?? 1),
              label: data.labels[index] ?? '',
              series: seriesIndex,
            },
          ]
        : [],
    ),
  );
  const dx = scale(
    settle.map((point) => point.x),
    plot.left,
    plot.width,
  );
  const dy = scale(
    settle.map((point) => point.y),
    plot.top,
    plot.height,
  );
  const max = settle.reduce((n, row) => Math.max(n, row.r), 1);
  return settle.slice(0, 7000).map((point, index) => (
    <circle
      key={index}
      cx={plot.left * 2 + plot.width - dx(point.x)}
      cy={dy(point.y)}
      r={3 + 16 * Math.sqrt(point.r / max)}
      fill={color(point.series)}
      opacity={0.68}
    >
      <title>
        {point.label}: {point.y}
      </title>
    </circle>
  ));
}

function hierarchy(nodes: HierarchyNode[], plot: Plot, radial: boolean) {
  const children = nodes.filter((node) => node.value > 0).slice(0, 100);
  const total = children.reduce((sum, row) => sum + row.value, 0);
  if (total === 0) return null;
  if (radial) {
    const r = Math.min(plot.width, plot.height) / 2;
    const x = plot.left + plot.width / 2,
      y = plot.top + plot.height / 2;
    const arcs: ReactNode[] = [];
    function add(
      level: HierarchyNode[],
      first: number,
      length: number,
      depth: number,
      base: number,
    ) {
      if (depth > 3) return;
      const sum = level.reduce((value, node) => value + Math.max(0, node.value), 0);
      let position = first;
      const radius = (depth * r) / 4;
      level.slice(0, 80).forEach((item, index) => {
        const fraction = sum === 0 ? 0 : (length * Math.max(0, item.value)) / sum;
        if (fraction > 0.00001) {
          const circumference = 2 * Math.PI * radius;
          arcs.push(
            <circle
              key={arcs.length}
              cx={x}
              cy={y}
              r={radius}
              fill="none"
              stroke={color(depth === 1 ? index : base)}
              strokeWidth={r / 4 - 2}
              opacity={1 - (depth - 1) * 0.16}
              strokeDasharray={`${Math.max(0, fraction * circumference - 1)} ${circumference}`}
              strokeDashoffset={-position * circumference}
              transform={`rotate(-90 ${x} ${y})`}
            >
              <title>
                {item.label}: {item.value}
              </title>
            </circle>,
          );
          add(item.children, position, fraction, depth + 1, depth === 1 ? index : base);
          position += fraction;
        }
      });
    }
    add(children, 0, 1, 1, 0);
    return arcs;
  }
  let offset = plot.left;
  return children.map((node, index) => {
    const width = (plot.width * node.value) / total;
    const left = offset;
    offset += width;
    const inner = node.children.filter((item) => item.value > 0).slice(0, 40);
    let y = plot.top + 18;
    const sum = inner.reduce((n, item) => n + item.value, 0);
    return (
      <g key={index}>
        <rect
          x={left}
          y={plot.top}
          width={Math.max(0, width - 2)}
          height={plot.height}
          fill={color(index)}
        />
        {inner.map((child, childIndex) => {
          const height = ((plot.height - 18) * child.value) / sum,
            top = y;
          y += height;
          return (
            <rect
              key={childIndex}
              x={left + 2}
              y={top}
              width={Math.max(0, width - 6)}
              height={Math.max(0, height - 2)}
              fill="#fff"
              opacity={0.12 + (childIndex % 4) * 0.09}
            >
              <title>
                {child.label}: {child.value}
              </title>
            </rect>
          );
        })}
        {width > 40 ? (
          <text x={left + 4} y={plot.top + 13} fill="#fff" fontSize={10}>
            {fit(node.label, width - 8, 10)}
          </text>
        ) : null}
        {width > 36 && (
          <text x={left + 4} y={plot.top + 29} fill="#fff" fontSize={10}>
            {fit(formatValue(node.value, undefined), width - 8, 10)}
          </text>
        )}
        <title>
          {node.label}: {node.value}
        </title>
      </g>
    );
  });
}

function radar(data: ChartData, plot: Plot, filled: boolean, markers: boolean) {
  const count = Math.min(200, data.labels.length);
  if (count === 0) return null;
  const r = Math.max(8, Math.min(plot.width - 55, plot.height - 22) / 2);
  const cx = plot.left + plot.width / 2;
  const cy = plot.top + plot.height / 2;
  const point = (index: number, amount: number) => {
    const angle = (index / count) * 2 * Math.PI - Math.PI / 2;
    return [cx + r * amount * Math.cos(angle), cy + r * amount * Math.sin(angle)] as const;
  };
  const shown = data.series.slice(0, 24);
  const numbers = shown.flatMap((series) => series.values.slice(0, count).filter(finite));
  const axis = niceScale(Math.min(0, ...numbers), Math.max(0, ...numbers), 4);
  const radius = (value: number) => (value - axis.min) / (axis.max - axis.min);
  return (
    <>
      {axis.ticks.map((value) => {
        const level = radius(value);
        return (
          <g key={value}>
            <polygon
              points={Array.from({ length: count }, (_, i) => point(i, level)).join(' ')}
              stroke={GRID}
              fill="none"
            />
            <text x={cx + 3} y={cy - r * level + 3} fontSize={9} fill={MUTED}>
              {formatValue(value, undefined)}
            </text>
          </g>
        );
      })}
      {data.labels.slice(0, count).map((label, index) => {
        const [outerX, outerY] = point(index, 1);
        const [x, y] = point(index, 1.14);
        return (
          <g key={index}>
            <line x1={cx} x2={outerX} y1={cy} y2={outerY} stroke={GRID} />
            <text x={x} y={y + 3} textAnchor="middle" fontSize={10}>
              {fit(label, 65, 10)}
            </text>
          </g>
        );
      })}
      {shown.map((series, index) => {
        const points = Array.from({ length: count }, (_, i) =>
          point(i, radius(series.values[i] ?? 0)),
        );
        return (
          <g key={index}>
            <polygon
              points={points.join(' ')}
              stroke={color(index)}
              strokeWidth={2}
              fill={filled ? color(index) : 'none'}
              fillOpacity={0.2}
            />
            {points.map(([x, y], i) => (
              <circle
                key={i}
                cx={x}
                cy={y}
                r={markers ? 3 : 4}
                fill={markers ? color(index) : 'transparent'}
              >
                <title>
                  {data.labels[i]}: {series.values[i] ?? '–'}
                </title>
              </circle>
            ))}
          </g>
        );
      })}
    </>
  );
}

function funnel(data: ChartData, plot: Plot) {
  const values = (data.series[0]?.values ?? [])
    .flatMap((value, index) => (finite(value) ? [{ value, label: data.labels[index] ?? '' }] : []))
    .slice(0, 200);
  const max = values.reduce((a, point) => Math.max(a, point.value), 1);
  const step = plot.height / Math.max(values.length, 1);
  const labelRoom = Math.min(96, plot.width / 4);
  const width = plot.width - labelRoom;
  const x = plot.left + labelRoom + width / 2;
  return values.map(({ value, label }, index) => {
    const size = (width * Math.max(0, value)) / max;
    const y = plot.top + index * step;
    const text = formatValue(value, undefined);
    return (
      <g key={index}>
        <rect x={x - size / 2} y={y} width={size} height={Math.max(1, step - 2)} fill={color(0)}>
          <title>
            {label}: {text}
          </title>
        </rect>
        {step > 12 && (
          <>
            <text x={plot.left + labelRoom - 6} y={y + step / 2 + 3} textAnchor="end" fontSize={10}>
              {fit(label, labelRoom - 8, 10)}
            </text>
            <text
              x={x}
              y={y + step / 2 + 3}
              textAnchor="middle"
              fill={size > 35 ? '#fff' : MUTED}
              fontSize={10}
            >
              {text}
            </text>
          </>
        )}
      </g>
    );
  });
}

/** Excel's histogram: one bar per interval of the bins, the first closed "[a, b]" and the rest
 * "(a, b]", separated by the series' gap width (6% unless set), over a count axis. The bounds
 * are rounded as Excel shows them: to whole numbers when the intervals are wider than 10, else
 * to one decimal more than the interval's width needs. */
function histogram(
  chart: Chart,
  bins: Extract<InsertChartData, { type: 'histogram' }>['bins'],
  plot: Plot,
) {
  const spec = chart.spec;
  const maxCount = Math.max(1, ...bins.map((bin) => bin.count));
  const step = Math.max(1, Math.ceil(niceStep(maxCount, 6)));
  const max = Math.ceil(maxCount / step) * step;
  const bottom = plot.top + plot.height;
  const y = (n: number) => bottom - (n / max) * plot.height;
  const width = plot.width / Math.max(1, bins.length);
  const gapWidth = (spec.appearance?.gapWidth ?? HISTOGRAM_GAP) / 100;
  const gap = width - width / (1 + gapWidth);
  const first = bins[0];
  const binWidth = first === undefined ? 1 : first.end - first.start;
  const decimals =
    binWidth > 10 || binWidth <= 0
      ? 0
      : Math.min(12, Math.max(0, Math.ceil(-Math.log10(binWidth)) + 1));
  const bound = (n: number) => String(Number(n.toFixed(decimals)));
  const labelEvery = Math.max(1, Math.ceil(62 / width));
  return (
    <>
      {!spec.verticalAxis?.hidden && !spec.verticalAxis?.hideLabels ? (
        <g role="group" aria-label="Frequency axis">
          {Array.from({ length: max / step + 1 }, (_, i) => {
            const count = i * step;
            return (
              <g key={count}>
                <line
                  x1={plot.left}
                  x2={plot.left + plot.width}
                  y1={y(count)}
                  y2={y(count)}
                  stroke={GRID}
                />
                <text
                  x={plot.left - 5}
                  y={y(count) + 3}
                  textAnchor="end"
                  fontSize={10}
                  fill={MUTED}
                >
                  {count}
                </text>
              </g>
            );
          })}
        </g>
      ) : null}
      <line x1={plot.left} x2={plot.left + plot.width} y1={bottom} y2={bottom} stroke={GRID} />
      {bins.map((bin, i) => {
        const x = plot.left + i * width;
        const label = `${i === 0 ? '[' : '('}${bound(bin.start)}, ${bound(bin.end)}]`;
        return (
          <g key={i}>
            <rect
              data-histogram-bin=""
              x={x + gap / 2}
              y={y(bin.count)}
              width={width - gap}
              height={bottom - y(bin.count)}
              fill={spec.series[0]?.color ?? color(0)}
              stroke={spec.series[0]?.outline}
            >
              <title>
                {label}: {bin.count}
              </title>
            </rect>
            {i % labelEvery === 0 &&
            !spec.horizontalAxis?.hidden &&
            !spec.horizontalAxis?.hideLabels ? (
              <text x={x + width / 2} y={bottom + 17} textAnchor="middle" fontSize={10}>
                {label}
              </text>
            ) : null}
          </g>
        );
      })}
    </>
  );
}

function drawing(chart: Chart, data: InsertChartData, plot: Plot): ReactNode {
  switch (data.type) {
    case 'bubble':
      return bubble(data.data, data.sizes, plot);
    case 'histogram':
      return histogram(chart, data.bins, plot);
    case 'pareto': {
      const points = data.points.slice(0, 500);
      const denominator = points.reduce((sum, row) => sum + row.count, 0) || 1;
      let cumulative = 0;
      return bars(
        points.map((point) => ({ label: point.label, start: 0, end: point.count })),
        plot,
        points.map((point) => (cumulative += point.count) / denominator),
      );
    }
    case 'waterfall':
      return bars(
        data.points.slice(0, 500).flatMap((point, index) =>
          point
            ? [
                {
                  label: data.labels[index] ?? '',
                  start: point.start,
                  end: point.end,
                  color: point.total ? color(2) : point.end >= point.start ? color(0) : color(1),
                },
              ]
            : [],
        ),
        plot,
        undefined,
        true,
      );
    case 'hierarchy':
      return hierarchy(data.nodes, plot, chart.spec.kind === 'sunburst');
    case 'boxAndWhisker': {
      const boxes = data.boxes.filter((box) => box != null).slice(0, 100);
      const y = scale(
        boxes.flatMap((box) => [box.lowerWhisker, box.upperWhisker, ...box.outliers]),
        plot.top,
        plot.height,
      );
      const step = plot.width / Math.max(boxes.length, 1);
      return boxes.map((box, index) => {
        const center = plot.left + (index + 0.5) * step;
        const width = step * 0.48;
        return (
          <g key={index} stroke={color(index)} strokeWidth={1.5}>
            <line x1={center} x2={center} y1={y(box.upperWhisker)} y2={y(box.lowerWhisker)} />
            <rect
              x={center - width / 2}
              y={y(box.thirdQuartile)}
              width={width}
              height={Math.max(1, y(box.firstQuartile) - y(box.thirdQuartile))}
              fill="#eee8f6"
            />
            <line
              x1={center - width / 2}
              x2={center + width / 2}
              y1={y(box.median)}
              y2={y(box.median)}
            />
            {box.outliers.slice(0, 300).map((value, outlier) => (
              <circle key={outlier} cx={center} cy={y(value)} r={2} />
            ))}
          </g>
        );
      });
    }
    case 'standard':
      return chart.spec.kind === 'radar'
        ? radar(
            data.data,
            plot,
            chart.spec.insertOptions?.filledRadar ?? false,
            chart.spec.insertOptions?.markers ?? false,
          )
        : chart.spec.kind === 'funnel'
          ? funnel(data.data, plot)
          : null;
  }
}

export function InsertChartSvg({ chart, data }: { chart: Chart; data: InsertChartData }) {
  const { width, height, spec } = chart;
  const position = titlePosition(spec);
  const title = position === 'none' ? undefined : spec.title;
  const titleStyle = svgText(spec.appearance?.titleText, 17, MUTED);
  const legends =
    data.type === 'waterfall'
      ? ['Increase', 'Decrease', 'Total']
      : data.type === 'standard' && spec.kind === 'radar'
        ? data.data.series.map((series, index) => series.name || `Series ${index + 1}`)
        : data.type === 'hierarchy'
          ? data.nodes.map((node) => node.label)
          : [];
  const at =
    !spec.legend || spec.legend === 'auto'
      ? data.type === 'waterfall'
        ? 'top'
        : 'bottom'
      : spec.legend;
  const side = at === 'left' || at === 'right';
  const sideW = Math.min(96, width / 4);
  const legendStyle = svgText(spec.appearance?.legendText, 10, MUTED);
  const rowHeight = Math.max(16, legendStyle.fontSize + 6);
  const shown =
    at === 'none'
      ? []
      : legends.slice(0, Math.max(1, Math.floor(side ? (height - 35) / rowHeight : width / 85)));
  const atTop = at === 'top';
  const top =
    (title && position === 'above' ? titleStyle.fontSize + 20 : 20) +
    (shown.length > 0 && atTop ? rowHeight + 6 : 0);
  const plot = {
    left: 42 + (shown.length && at === 'left' ? sideW : 0),
    top,
    width: Math.max(1, width - 58 - (shown.length && side ? sideW : 0)),
    height: Math.max(1, height - top - (shown.length > 0 && at === 'bottom' ? rowHeight + 26 : 26)),
  };
  const legendY = atTop ? top - 10 : at === 'inside' ? top + 15 : height - 12;
  const legendW = side ? sideW : Math.min(86, (width - 24) / Math.max(1, shown.length));
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width={width}
      height={height}
      className="chart-svg"
      role="group"
      aria-label={spec.title || spec.kind}
      aria-description={spec.appearance?.altText}
      fontFamily={spec.font || FONT}
      fill="#282434"
    >
      <rect width={width} height={height} fill={spec.background ?? '#fff'} stroke={spec.border} />
      {drawing(chart, data, plot)}
      {shown.length > 0 && (
        <g role="list" aria-label="Legend">
          {shown.map((label, index) => {
            const x = side
              ? at === 'left'
                ? 12
                : width - legendW
              : (width - legendW * shown.length) / 2 + index * legendW;
            const y = side ? top + 10 + index * rowHeight : legendY;
            return (
              <g key={index} role="listitem" aria-label={label}>
                <rect x={x} y={y - 8} width={9} height={9} fill={color(index)} />
                <text x={x + 13} y={y} {...legendStyle}>
                  {fit(label, legendW - 13, legendStyle.fontSize)}
                </text>
              </g>
            );
          })}
        </g>
      )}
      {title && (
        <text x={width / 2} y={titleStyle.fontSize + 5} textAnchor="middle" {...titleStyle}>
          {fit(title, width - 24, titleStyle.fontSize, titleStyle.fontWeight)}
        </text>
      )}
    </svg>
  );
}
