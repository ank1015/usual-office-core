// Native visualizations for the additional chart families in the insert gallery.

import type { Chart, ChartData, HierarchyNode, InsertChartData } from '@usual-office/core/sheets';
import type { ReactNode } from 'react';

const palette = ['#6952a2', '#4c8392', '#d09b55', '#a86680', '#588367', '#8c678d', '#556ba0'];
const color = (index: number) => palette[index % palette.length] ?? '#6952a2';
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

function bars(data: Bars[], plot: Plot, line?: readonly number[], gap = 0.2) {
  const xs = plot.width / Math.max(1, data.length);
  const y = scale(
    data.flatMap(({ start, end }) => [start, end]),
    plot.top,
    plot.height,
    true,
  );
  return (
    <>
      <line x1={plot.left} x2={plot.left + plot.width} y1={y(0)} y2={y(0)} stroke="#b5acbf" />
      {data.map(({ label, start, end, color: ink }, index) => (
        <g key={index}>
          <rect
            x={plot.left + xs * (index + gap / 2)}
            y={Math.min(y(start), y(end))}
            width={xs * (1 - gap)}
            height={Math.max(1, Math.abs(y(start) - y(end)))}
            fill={ink ?? color(0)}
          >
            <title>
              {label}: {end}
            </title>
          </rect>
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
            {node.label.slice(0, Math.floor(width / 7))}
          </text>
        ) : null}
        <title>
          {node.label}: {node.value}
        </title>
      </g>
    );
  });
}

function radar(data: ChartData, plot: Plot, filled: boolean) {
  const count = Math.min(200, data.labels.length);
  const r = Math.min(plot.width, plot.height) / 2;
  const point = (index: number, amount: number) => {
    const angle = (index / Math.max(1, count)) * 2 * Math.PI - Math.PI / 2;
    return [
      plot.left + plot.width / 2 + r * amount * Math.cos(angle),
      plot.top + plot.height / 2 + r * amount * Math.sin(angle),
    ].join(',');
  };
  const max = data.series.reduce(
    (all, series) =>
      series.values.reduce<number>((value, n) => Math.max(value, finite(n) ? Math.abs(n) : 0), all),
    1,
  );
  return (
    <>
      {[0.25, 0.5, 0.75, 1].map((level) => (
        <polygon
          key={level}
          points={Array.from({ length: count }, (_, i) => point(i, level)).join(' ')}
          stroke="#ddd7e5"
          fill="none"
        />
      ))}
      {data.series.slice(0, 24).map((series, index) => (
        <polygon
          key={index}
          points={Array.from({ length: count }, (_, i) =>
            point(i, Math.abs(series.values[i] ?? 0) / max),
          ).join(' ')}
          stroke={color(index)}
          strokeWidth={2}
          fill={filled ? color(index) : 'none'}
          fillOpacity={0.16}
        />
      ))}
    </>
  );
}

function funnel(data: ChartData, plot: Plot) {
  const values = (data.series[0]?.values ?? []).filter(finite).slice(0, 200);
  const max = values.reduce((a, b) => Math.max(a, b), 1);
  const step = plot.height / Math.max(values.length, 1);
  return values.map((value, index) => {
    const width = (plot.width * Math.max(0, value)) / max;
    const next = (plot.width * Math.max(0, values[index + 1] ?? value * 0.6)) / max;
    const x = plot.left + plot.width / 2,
      y = plot.top + index * step,
      bottom = y + step - 2;
    return (
      <polygon
        key={index}
        points={`${x - width / 2},${y} ${x + width / 2},${y} ${x + next / 2},${bottom} ${x - next / 2},${bottom}`}
        fill={color(index)}
      >
        <title>
          {data.labels[index]}: {value}
        </title>
      </polygon>
    );
  });
}

function drawing(chart: Chart, data: InsertChartData, plot: Plot): ReactNode {
  switch (data.type) {
    case 'bubble':
      return bubble(data.data, data.sizes, plot);
    case 'histogram':
      return bars(
        data.bins.map((bin, index) => ({
          label: `${index === 0 ? '[' : '('}${Number(bin.start.toPrecision(6))}, ${Number(bin.end.toPrecision(6))}]`,
          start: 0,
          end: bin.count,
        })),
        plot,
        undefined,
        0,
      );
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
                  color: point.total ? color(0) : point.end >= point.start ? color(4) : color(3),
                },
              ]
            : [],
        ),
        plot,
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
        ? radar(data.data, plot, chart.spec.insertOptions?.filledRadar ?? false)
        : chart.spec.kind === 'funnel'
          ? funnel(data.data, plot)
          : null;
  }
}

export function InsertChartSvg({ chart, data }: { chart: Chart; data: InsertChartData }) {
  const { width, height, spec } = chart;
  const top = spec.title && !spec.insertOptions?.overlayTitle ? 40 : 20;
  const plot = {
    left: 28,
    top,
    width: Math.max(1, width - 52),
    height: Math.max(1, height - top - 30),
  };
  return (
    <svg
      width={width}
      height={height}
      className="chart-svg"
      role="img"
      aria-label={spec.title || spec.kind}
      fontFamily={spec.font || 'Inter, sans-serif'}
      fill="#282434"
    >
      <rect width={width} height={height} fill={spec.background ?? '#fff'} stroke={spec.border} />
      {drawing(chart, data, plot)}
      {spec.title ? (
        <text
          textAnchor={spec.insertOptions?.overlayTitle ? 'middle' : undefined}
          x={spec.insertOptions?.overlayTitle ? width / 2 : 18}
          y={24}
          fontSize={16}
        >
          {spec.title}
        </text>
      ) : null}
    </svg>
  );
}
