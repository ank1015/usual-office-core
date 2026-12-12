// A chart drawn in SVG from its spec and its data: titles, legend, the plot (`axes.tsx`,
// `pie.tsx`) and the tooltip, in the spec's font, background and border. Each mark is an
// image named by its label, series and value, which the pointer shows as a tooltip.

import type { Chart, ChartData, ChartSpec, LegendPosition } from '@usual-office/core/sheets';
import { memo, type ReactNode, useId } from 'react';

import { Axes } from './axes.tsx';
import {
  type Box,
  type ChartFormats,
  fit,
  GRID,
  FONT,
  formatValue,
  type Hover,
  INK,
  isNumber,
  isPie,
  kindOf,
  MUTED,
  percentOf,
  type PlotProps,
  SERIES_COLORS,
  seriesColor,
  seriesName,
  textWidth,
  hasDataTable,
  titlePosition,
  svgText,
  type ChartTextStyle,
} from './look.ts';
import { Pie } from './pie.tsx';

export {
  type ChartFormats,
  FONT,
  type Hover,
  isNumber,
  SERIES_COLORS,
  seriesColor,
  seriesName,
  textWidth,
  svgText,
  type ChartTextStyle,
} from './look.ts';

type Props = {
  chart: Pick<Chart, 'spec' | 'width' | 'height'>;
  data: ChartData | { error: string };
  formats: ChartFormats;
  hover?: Hover | undefined;
  onHover?: (hover: Hover | undefined) => void;
};

/** Where Auto puts the legend: right of a pie, on top of several series, else none. */
function legendAt(spec: ChartSpec, data: ChartData): LegendPosition {
  const at = spec.legend ?? 'auto';
  if (at !== 'auto') return at;
  if (isPie(spec)) return 'right';
  return data.series.length > 1 ? 'top' : 'none';
}

type LegendItem = { label: string; color: string; line: boolean };

function Legend({
  items,
  at,
  box,
  style,
}: {
  style?: ChartTextStyle | undefined;
  items: LegendItem[];
  at: LegendPosition;
  box: { left: number; top: number; width: number; height: number };
}) {
  const text = svgText(style, 12, INK);
  const size = text.fontSize;
  if (at === 'left' || at === 'right') {
    const rows = Math.max(1, Math.floor(box.height / 20));
    const shown = items.slice(0, rows);
    const startY = box.top + Math.max(0, (box.height - shown.length * 20) / 2);
    return (
      <g role="list" aria-label="Legend">
        {shown.map((item, i) => (
          <g key={i} role="listitem" aria-label={item.label}>
            <LegendKey item={item} x={box.left} y={startY + i * 20 + 10} />
            <text x={box.left + 16} y={startY + i * 20 + 14} {...text}>
              {fit(item.label, box.width - 18, size)}
            </text>
          </g>
        ))}
      </g>
    );
  }
  // In a row, centred (or right-aligned inside the plot); what does not fit is left out.
  const widths = items.map((item) => 16 + Math.min(textWidth(item.label, size), 160) + 14);
  let total = 0;
  let count = 0;
  for (const w of widths) {
    if (total + w > box.width && count > 0) break;
    total += w;
    count++;
  }
  const start = at === 'inside' ? box.left + box.width - total : box.left + (box.width - total) / 2;
  const lefts = widths.map((_, i) => start + widths.slice(0, i).reduce((a, b) => a + b, 0));
  const y = box.top + box.height / 2;
  return (
    <g role="list" aria-label="Legend">
      {items.slice(0, count).map((item, i) => {
        const at0 = lefts[i] ?? start;
        return (
          <g key={i} role="listitem" aria-label={item.label}>
            <LegendKey item={item} x={at0} y={y} />
            <text x={at0 + 16} y={y + 4} {...text}>
              {fit(item.label, 160, size)}
            </text>
          </g>
        );
      })}
    </g>
  );
}

function LegendKey({ item, x, y }: { item: LegendItem; x: number; y: number }) {
  return item.line ? (
    <line x1={x} x2={x + 12} y1={y} y2={y} stroke={item.color} strokeWidth={2} />
  ) : (
    <rect x={x + 1} y={y - 5} width={10} height={10} rx={2} fill={item.color} />
  );
}

/** A frame's text in the middle of the chart: no data, or data that cannot be read. */
function Message({ text, x, y }: { text: string; x: number; y: number }) {
  return (
    <text x={x} y={y} textAnchor="middle" fontSize={13} fill={MUTED}>
      {text}
    </text>
  );
}

/** Drawn again only when what it draws changes: not when the cells around it are selected. */
export const ChartSvg = memo(
  function ChartSvg({ chart, data, formats, hover, onHover }: Props) {
    const { spec, width, height } = chart;
    const id = useId().replaceAll(':', '');
    const background = spec.background ?? '#ffffff';
    const children: ReactNode[] = [];
    const box: Box = { left: 16, top: 12, right: width - 16, bottom: height - 12 };

    const titleStyle = svgText(spec.appearance?.titleText, 17, MUTED);
    const position = titlePosition(spec);
    const title =
      spec.title && position !== 'none' ? (
        <text x={width / 2} y={box.top + titleStyle.fontSize} textAnchor="middle" {...titleStyle}>
          {fit(spec.title, box.right - box.left, titleStyle.fontSize, titleStyle.fontWeight)}
        </text>
      ) : null;
    if (title && position === 'above') box.top += titleStyle.fontSize + 11;
    if (spec.subtitle) {
      children.push(
        <text key="subtitle" x={box.left} y={box.top + 12} fontSize={12} fill={MUTED}>
          {fit(spec.subtitle, box.right - box.left, 12)}
        </text>,
      );
      box.top += 20;
    }
    if (spec.subtitle) box.top += 4;

    const center = { x: width / 2, y: (box.top + box.bottom) / 2 };
    let body: ReactNode;
    if ('error' in data) {
      body = <Message text="This chart's data can't be read" {...center} />;
    } else {
      body = (
        <Plot
          spec={spec}
          data={data}
          formats={formats}
          box={box}
          hover={hover}
          onHover={onHover}
          id={id}
        />
      );
    }

    const name = spec.title || 'Chart';
    return (
      <svg
        xmlns="http://www.w3.org/2000/svg"
        width={width}
        height={height}
        viewBox={`0 0 ${width} ${height}`}
        fontFamily={spec.font ? `'${spec.font.replaceAll("'", '')}', ${FONT}` : FONT}
        aria-label={name}
        aria-description={spec.appearance?.altText}
        role="group"
        onPointerLeave={() => onHover?.(undefined)}
      >
        <rect width={width} height={height} fill={background} />
        {spec.border ? (
          <rect
            x={0.5}
            y={0.5}
            width={Math.max(0, width - 1)}
            height={Math.max(0, height - 1)}
            fill="none"
            stroke={spec.border}
          />
        ) : null}
        {children}
        {body}
        {title}
      </svg>
    );
  },
  (a, b) =>
    a.chart.spec === b.chart.spec &&
    a.chart.width === b.chart.width &&
    a.chart.height === b.chart.height &&
    a.data === b.data &&
    a.formats === b.formats &&
    a.hover === b.hover &&
    a.onHover === b.onHover,
);

/** The labels as shown: numbers and dates in the labels' format. */
export function labelTexts(data: ChartData, formats: ChartFormats) {
  return data.labels.map((label, i) => {
    const x = data.x[i];
    return !isNumber(x) || formats.labels === undefined ? label : formatValue(x, formats.labels);
  });
}

function Plot(props: Omit<PlotProps, 'labels'>) {
  const { spec, data, box } = props;
  const labels = labelTexts(data, props.formats);
  const center = { x: (box.left + box.right) / 2, y: (box.top + box.bottom) / 2 };
  const numbers = data.series.flatMap((s) => s.values.filter(isNumber));
  if (data.series.length === 0 || numbers.length === 0) {
    return <Message text="No data" {...center} />;
  }
  const at = legendAt(spec, data);
  const legendStyle = spec.appearance?.legendText;
  const legendHeight = Math.max(20, (legendStyle?.size ?? 12) + 6);
  const tableRows =
    hasDataTable(spec) && !isPie(spec)
      ? Math.min(data.series.length, Math.max(1, Math.floor((box.bottom - box.top) / 45)))
      : 0;
  const items: LegendItem[] = isPie(spec)
    ? labels.map((label, i) => ({
        label,
        color: SERIES_COLORS[i % SERIES_COLORS.length] ?? INK,
        line: false,
      }))
    : data.series.map((_, i) => ({
        label: seriesName(data, i),
        color: seriesColor(spec, i),
        line: ['line'].includes(kindOf(spec, data, i)),
      }));
  const plot = { ...box, bottom: box.bottom - (tableRows ? (tableRows + 1) * 17 + 6 : 0) };
  let legend: ReactNode = null;
  if (at === 'top' || at === 'bottom') {
    const top = at === 'top' ? plot.top : plot.bottom - legendHeight;
    legend = (
      <Legend
        items={items}
        style={legendStyle}
        at={at}
        box={{ left: plot.left, top, width: plot.right - plot.left, height: legendHeight }}
      />
    );
    if (at === 'top') plot.top += legendHeight + 8;
    else plot.bottom -= legendHeight + 8;
  } else if (at === 'left' || at === 'right') {
    const w = Math.min(
      (plot.right - plot.left) / 3,
      Math.max(...items.map((i) => textWidth(i.label, 12))) + 22,
    );
    const left = at === 'left' ? plot.left : plot.right - w;
    legend = (
      <Legend
        items={items}
        style={legendStyle}
        at={at}
        box={{ left, top: plot.top, width: w, height: plot.bottom - plot.top }}
      />
    );
    if (at === 'left') plot.left += w + 12;
    else plot.right -= w + 12;
  }
  const marks = isPie(spec) ? (
    <Pie {...props} labels={labels} box={plot} />
  ) : (
    <Axes {...props} labels={labels} box={plot} />
  );
  return (
    <>
      {marks}
      {at === 'inside' ? (
        <Legend
          items={items}
          at="inside"
          style={legendStyle}
          box={{
            left: plot.left,
            top: plot.top,
            width: plot.right - plot.left - 8,
            height: legendHeight,
          }}
        />
      ) : (
        legend
      )}
      {tableRows > 0 && (
        <DataTable
          data={data}
          labels={labels}
          formats={props.formats}
          count={tableRows}
          box={{ ...box, top: box.bottom - (tableRows + 1) * 17 }}
        />
      )}
      <Tooltip {...props} labels={labels} />
    </>
  );
}

function DataTable({
  data,
  labels,
  formats,
  count,
  box,
}: {
  data: ChartData;
  labels: string[];
  formats: ChartFormats;
  count: number;
  box: Box;
}) {
  const nameWidth = Math.min(100, (box.right - box.left) / 4);
  const points = Math.min(
    labels.length,
    Math.max(1, Math.floor((box.right - box.left - nameWidth) / 36)),
  );
  const cellWidth = (box.right - box.left - nameWidth) / points;
  const dataRows = [
    ['', ...labels.slice(0, points)],
    ...data.series
      .slice(0, count)
      .map((series, index) => [
        seriesName(data, index),
        ...series.values
          .slice(0, points)
          .map((value) => (isNumber(value) ? formatValue(value, formats.series[index]) : '')),
      ]),
  ];
  return (
    <g role="table" aria-label="Chart data table" fontSize={10}>
      {dataRows.map((row, index) => (
        <g role="row" key={index}>
          {row.map((text, column) => {
            const x = column === 0 ? box.left : box.left + nameWidth + (column - 1) * cellWidth;
            const y = box.top + index * 17;
            const width = column === 0 ? nameWidth : cellWidth;
            return (
              <g key={column} role={index === 0 ? 'columnheader' : 'cell'} aria-label={text}>
                <rect x={x} y={y} width={width} height={17} fill="#fff" stroke={GRID} />
                <text x={x + 4} y={y + 12} fill={INK}>
                  {fit(text, width - 8, 10)}
                </text>
              </g>
            );
          })}
        </g>
      ))}
    </g>
  );
}

function Tooltip({ spec, data, formats, hover, labels, box }: PlotProps) {
  if (hover === undefined) return null;
  const value = data.series[hover.series]?.values[hover.point];
  if (!isNumber(value)) return null;
  const pie = isPie(spec);
  const title = labels[hover.point] ?? '';
  const line = pie
    ? `${formatValue(value, formats.series[0])} (${percentOf(data, hover.point)})`
    : `${seriesName(data, hover.series)}: ${formatValue(value, formats.series[hover.series])}`;
  const w = Math.max(textWidth(title, 12, 600), textWidth(line, 12)) + 20;
  const h = 44;
  const x = Math.min(Math.max(hover.x - w / 2, 4), box.right + 12 - w);
  const above = hover.y - h - 10;
  const y = above < 4 ? hover.y + 12 : above;
  return (
    <g role="tooltip" pointerEvents="none">
      <rect x={x} y={y} width={w} height={h} rx={4} fill="#ffffff" stroke="#dadce0" />
      <text x={x + 10} y={y + 18} fontSize={12} fontWeight={600} fill={INK}>
        {title}
      </text>
      <text x={x + 10} y={y + 35} fontSize={12} fill={MUTED}>
        {line}
      </text>
    </g>
  );
}
