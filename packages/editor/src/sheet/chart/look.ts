// What every part of a drawn chart shares: its colours, its text, how its values are written,
// and how each series is drawn.

import {
  type ChartData,
  type ChartSpec,
  formatNumber,
  type NumberFormat,
  type PointShape,
  type SeriesKind,
} from '@usual-office/core/sheets';

export const SERIES_COLORS = [
  '#4472c4',
  '#ed7d31',
  '#a5a5a5',
  '#ffc000',
  '#5b9bd5',
  '#70ad47',
  '#264478',
  '#9e480e',
  '#636363',
  '#997300',
];

export function titlePosition(spec: ChartSpec) {
  return spec.appearance?.titlePosition ?? (spec.insertOptions?.overlayTitle ? 'overlay' : 'above');
}

export function hasDataTable(spec: ChartSpec) {
  return !!(spec.appearance?.dataTable || spec.insertOptions?.dataTable);
}

export function withDataTable(spec: ChartSpec, show: boolean): ChartSpec {
  const next = { ...spec, appearance: { ...spec.appearance, dataTable: show } };
  if (spec.insertOptions?.dataTable !== undefined) {
    next.insertOptions = { ...spec.insertOptions };
    delete next.insertOptions.dataTable;
  }
  return next;
}

export const FONT = 'Calibri, Carlito, system-ui, sans-serif';
export type ChartTextStyle = NonNullable<NonNullable<ChartSpec['appearance']>['titleText']>;

export function svgText(style: ChartTextStyle | undefined, fontSize: number, fill: string) {
  return {
    fontSize: style?.size ?? fontSize,
    fontWeight: style?.bold ? 700 : undefined,
    fontStyle: style?.italic ? 'italic' : undefined,
    fill: style?.color ?? fill,
  } as const;
}

export const INK = '#202124';
export const MUTED = '#5f6368';
export const GRID = '#e8eaed';
export const MINOR_GRID = '#f1f3f4';
export const AXIS = '#9aa0a6';

/** Number formats of the data: of each series' values and of the labels. */
export type ChartFormats = {
  series: (NumberFormat | undefined)[];
  labels: NumberFormat | undefined;
};

/** The mark under the pointer, and where its tooltip goes, in the chart's pixels. */
export type Hover = { series: number; point: number; x: number; y: number };

export type Box = { left: number; top: number; right: number; bottom: number };

/** What the plot of a chart is drawn from. */
export type PlotProps = {
  spec: ChartSpec;
  data: ChartData;
  formats: ChartFormats;
  box: Box;
  /** The labels as shown. */
  labels: string[];
  hover: Hover | undefined;
  onHover: ((hover: Hover | undefined) => void) | undefined;
  /** Unique in the page, for the chart's clip paths. */
  id: string;
};

/** A value of the data: `null` (or absent) is a cell that is not a number. */
export function isNumber(v: number | null | undefined): v is number {
  return typeof v === 'number';
}

// Shared by every editor on the page: a canvas to measure text with.
let context: CanvasRenderingContext2D | null | undefined;

/** How wide a text is drawn, in pixels (in the app's font: near enough for other fonts). */
export function textWidth(text: string, size: number, weight = 400): number {
  if (context === undefined) {
    context =
      typeof document === 'undefined' ? null : document.createElement('canvas').getContext('2d');
  }
  if (context === null) return text.length * size * 0.56;
  context.font = `${weight} ${size}px ${FONT}`;
  return context.measureText(text).width;
}

/** The text cut with an ellipsis to fit a width. */
export function fit(text: string, width: number, size: number, weight = 400) {
  if (textWidth(text, size, weight) <= width) return text;
  let low = 0;
  let high = text.length;
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    if (textWidth(`${text.slice(0, mid)}…`, size, weight) <= width) low = mid;
    else high = mid - 1;
  }
  return low === 0 ? '' : `${text.slice(0, low)}…`;
}

export function formatValue(value: number, format: NumberFormat | undefined) {
  return formatNumber(value, format).text;
}

export function seriesColor(spec: ChartSpec, index: number) {
  return spec.series[index]?.color ?? SERIES_COLORS[index % SERIES_COLORS.length] ?? INK;
}

export function seriesName(data: ChartData, index: number) {
  return data.series[index]?.name || `Series ${index + 1}`;
}

/** How a series is drawn. */
export function kindOf(spec: ChartSpec, data: ChartData, index: number): SeriesKind | 'point' {
  switch (spec.kind) {
    case 'combo':
      return data.series[index]?.kind ?? (index === 0 ? 'column' : 'line');
    case 'line':
      return 'line';
    case 'area':
      return 'area';
    case 'scatter':
      return 'point';
    default:
      return 'column';
  }
}

export const isPie = (spec: ChartSpec) => spec.kind === 'pie' || spec.kind === 'doughnut';

/** A pie's share of its first series' values, as text. */
export function percentOf(data: ChartData, point: number) {
  const values = data.series[0]?.values ?? [];
  const total = values.reduce<number>((sum, v) => sum + (isNumber(v) && v > 0 ? v : 0), 0);
  const v = values[point] ?? 0;
  return `${total > 0 ? ((100 * (v ?? 0)) / total).toFixed(1) : '0'}%`;
}

/** The outline of a point of a shape, `size` pixels across, centred on (x, y). */
export function shapePath(shape: PointShape, x: number, y: number, size: number) {
  const r = size / 2;
  const polygon = (corners: number, inner = 0, turn = -Math.PI / 2) => {
    const n = inner > 0 ? corners * 2 : corners;
    return `${Array.from({ length: n }, (_, i) => {
      const a = turn + (i * 2 * Math.PI) / n;
      const radius = inner > 0 && i % 2 === 1 ? r * inner : r;
      return `${i ? 'L' : 'M'}${x + radius * Math.cos(a)} ${y + radius * Math.sin(a)}`;
    }).join('')}Z`;
  };
  switch (shape) {
    case 'circle':
      return `M${x - r} ${y}a${r} ${r} 0 1 0 ${size} 0a${r} ${r} 0 1 0 ${-size} 0Z`;
    case 'square':
      return `M${x - r} ${y - r}h${size}v${size}h${-size}Z`;
    case 'triangle':
      return polygon(3);
    case 'diamond':
      return polygon(4);
    case 'star':
      return polygon(5, 0.45);
    case 'polygon':
      return polygon(5);
  }
}
