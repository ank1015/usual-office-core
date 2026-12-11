// Charts on the slide (SLIDES-CHART-004): drawn by the painter from the engine's chart item,
// in its box: the title, the legend, the axes with gridlines and labels, and the series as
// columns, bars, lines, areas, slices or points, in the theme's colours.
import type { ChartView } from '@usual-office/core/slides';

type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
type Rect = { x: number; y: number; w: number; h: number };

function hexToRgb(hex: string): [number, number, number] {
  const h = hex.replace('#', '');
  return [0, 2, 4].map((i) => Number.parseInt(h.slice(i, i + 2), 16) || 0) as [
    number,
    number,
    number,
  ];
}

const byte = (v: number) => Math.round(Math.min(255, Math.max(0, v)));

function rgb([r, g, b]: [number, number, number]): string {
  const c = byte;
  return `rgb(${c(r)} ${c(g)} ${c(b)})`;
}

/** Towards black (`shade` < 1) or white (`tint` < 1), as DrawingML's modifiers do roughly. */
function shade(hex: string, by: number): string {
  return rgb(hexToRgb(hex).map((v) => v * by) as [number, number, number]);
}
function tint(hex: string, by: number): string {
  return rgb(hexToRgb(hex).map((v) => 255 - (255 - v) * by) as [number, number, number]);
}

/** The colour of the `i`th of `n` series (or slices), as the engine writes the chart's set. */
export function seriesColor(chart: ChartView, i: number, n: number, own?: string): string {
  if (own) return own;
  const accents = chart.accents;
  const accent = /^accent([1-6])$/.exec(chart.style);
  if (accent) {
    const base = accents[Number(accent[1]) - 1] ?? '#4472c4';
    const step = n > 1 ? (i * 100) / (n - 1) : 50;
    if (step < 50) return shade(base, (65 + step * 0.7) / 100);
    if (step > 50) return tint(base, (100 - (step - 50)) / 100);
    return base;
  }
  const base = accents[i % 6] ?? '#4472c4';
  return i < 6 ? base : shade(base, 0.6);
}

function niceStep(range: number, ticks: number): number {
  const raw = range / Math.max(1, ticks);
  const p = 10 ** Math.floor(Math.log10(raw || 1));
  const m = raw / p;
  return (m <= 1 ? 1 : m <= 2 ? 2 : m <= 2.5 ? 2.5 : m <= 5 ? 5 : 10) * p;
}

/** PowerPoint's automatic major unit: the range widened by 5% past its ends away from zero,
 * then 0.2, 0.5, 1 or 2 of its power of ten by the range's leading digits. */
function autoStep(min: number, max: number): number {
  const spread = max - min;
  const range = spread + (max > 0 ? spread * 0.05 : 0) + (min < 0 ? spread * 0.05 : 0);
  const power = Math.floor(Math.log10(range));
  const lead = range / 10 ** power;
  return (lead < 2.5 ? 0.2 : lead < 5 ? 0.5 : lead < 7.5 ? 1 : 2) * 10 ** power;
}

function scale(min: number, max: number, ticks = 6, auto = false) {
  if (min === max) {
    if (max === 0) max = 1;
    else if (max > 0) min = 0;
    else max = 0;
  }
  if (min > 0) min = 0;
  if (max < 0) max = 0;
  const step = auto ? autoStep(min, max) : niceStep(max - min, ticks);
  if (auto) {
    // The ends: past the 5%-widened range, to the next whole step.
    const spread = max - min;
    max = max > 0 ? max + spread * 0.05 : max;
    min = min < 0 ? min - spread * 0.05 : min;
  }
  const lo = Math.floor(min / step) * step;
  const hi = Math.ceil(max / step) * step;
  const values: number[] = [];
  for (let v = lo; v <= hi + step / 2; v += step) values.push(Math.round(v / step) * step);
  return { lo, hi: hi === lo ? lo + step : hi, values };
}

function label(v: number, percent: boolean): string {
  if (percent) return `${Math.round(v * 100)}%`;
  const abs = Math.abs(v);
  return abs >= 1e6 || (abs > 0 && abs < 1e-3)
    ? v.toExponential(1)
    : String(Math.round(v * 1000) / 1000);
}

/** Draws a chart into a box `width` × `height` with its top left at the origin. */
export function paintChart(ctx: Ctx, chart: ChartView, width: number, height: number): void {
  if (width <= 0 || height <= 0) return;
  const font = `"${chart.font}", Calibri, sans-serif`;
  const textColor = tint(chart.textColor.slice(0, 7), 0.65);
  // Plain lines (no line of their own) are drawn in the text colour, as PowerPoint draws them.
  const gridColor = chart.plainLines
    ? chart.textColor.slice(0, 7)
    : tint(chart.textColor.slice(0, 7), 0.15);
  const small = Math.max(9, Math.min(16, height / 22));
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, 0, width, height);
  ctx.clip();
  ctx.textBaseline = 'middle';
  let area: Rect = { x: 8, y: 8, w: width - 16, h: height - 16 };

  // The title.
  if (chart.title) {
    const size = Math.max(11, Math.min(25, height / 14));
    ctx.font = `${size}px ${font}`;
    ctx.fillStyle = textColor;
    ctx.textAlign = 'center';
    ctx.fillText(chart.title, width / 2, area.y + size * 0.8, width - 16);
    area = { ...area, y: area.y + size * 1.8, h: area.h - size * 1.8 };
  }

  const pie = chart.kind === 'pie' || chart.kind === 'doughnut';
  const series = pie ? chart.series.slice(0, 1) : chart.series;
  const n = series.length;
  const entries = pie
    ? chart.categories.map((c, i) => ({
        name: c,
        color: seriesColor(chart, i, chart.categories.length),
      }))
    : series.map((s, i) => ({ name: s.name, color: seriesColor(chart, i, n, s.color) }));

  // The legend.
  if (chart.legend !== 'none' && entries.length) {
    ctx.font = `${small}px ${font}`;
    const box = small * 0.7;
    const widths = entries.map((e) => ctx.measureText(e.name).width + box + small * 1.2);
    if (chart.legend === 'left' || chart.legend === 'right') {
      const w = Math.min(area.w / 3, Math.max(...widths));
      const total = entries.length * small * 1.5;
      const x = chart.legend === 'left' ? area.x : area.x + area.w - w;
      let y = area.y + (area.h - total) / 2 + small * 0.75;
      for (const e of entries) {
        ctx.fillStyle = e.color;
        ctx.fillRect(x, y - box / 2, box, box);
        ctx.fillStyle = textColor;
        ctx.textAlign = 'left';
        ctx.fillText(e.name, x + box + small * 0.4, y, w - box);
        y += small * 1.5;
      }
      area =
        chart.legend === 'left'
          ? { ...area, x: area.x + w + 8, w: area.w - w - 8 }
          : { ...area, w: area.w - w - 8 };
    } else {
      const total = widths.reduce((a, b) => a + b, 0);
      let x = area.x + Math.max(0, (area.w - total) / 2);
      const y = chart.legend === 'top' ? area.y + small * 0.6 : area.y + area.h - small * 0.6;
      entries.forEach((e, i) => {
        ctx.fillStyle = e.color;
        ctx.fillRect(x, y - box / 2, box, box);
        ctx.fillStyle = textColor;
        ctx.textAlign = 'left';
        ctx.fillText(e.name, x + box + small * 0.4, y);
        x += widths[i] ?? 0;
      });
      area =
        chart.legend === 'top'
          ? { ...area, y: area.y + small * 1.8, h: area.h - small * 1.8 }
          : { ...area, h: area.h - small * 1.8 };
    }
  }

  if (pie)
    paintPie(
      ctx,
      chart,
      area,
      entries.map((e) => e.color),
    );
  else if (chart.kind === 'scatter')
    paintScatter(ctx, chart, area, { font, small, textColor, gridColor });
  else paintAxes(ctx, chart, area, { font, small, textColor, gridColor });
  ctx.restore();
}

type Look = { font: string; small: number; textColor: string; gridColor: string };

function paintPie(ctx: Ctx, chart: ChartView, area: Rect, colors: string[]) {
  const values = (chart.series[0]?.values ?? []).map((v) => Math.max(0, v ?? 0));
  const total = values.reduce((a, b) => a + b, 0);
  const r = Math.max(0, Math.min(area.w, area.h) / 2 - 4);
  const cx = area.x + area.w / 2;
  const cy = area.y + area.h / 2;
  if (!total || r <= 0) return;
  let a = -Math.PI / 2;
  values.forEach((v, i) => {
    const sweep = (v / total) * Math.PI * 2;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.arc(cx, cy, r, a, a + sweep);
    ctx.closePath();
    ctx.fillStyle = colors[i] ?? '#888';
    // oxlint-disable-next-line unicorn/no-array-fill-with-reference-type -- a canvas's fill
    ctx.fill();
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 1.5;
    ctx.stroke();
    a += sweep;
  });
  if (chart.kind === 'doughnut') {
    ctx.save();
    ctx.globalCompositeOperation = 'destination-out';
    ctx.beginPath();
    ctx.arc(cx, cy, r * 0.5, 0, Math.PI * 2);
    // oxlint-disable-next-line unicorn/no-array-fill-with-reference-type -- a canvas's fill
    ctx.fill();
    ctx.restore();
  }
}

function paintAxes(ctx: Ctx, chart: ChartView, area: Rect, look: Look) {
  const { font, small, textColor, gridColor } = look;
  const bars = chart.kind === 'column' || chart.kind === 'bar';
  const horizontal = chart.kind === 'bar';
  const stacked = chart.stacking !== 'none';
  const percent = chart.stacking === 'percent';
  const series = chart.series;
  const count = Math.max(chart.categories.length, ...series.map((s) => s.values.length), 0);
  if (!count || !series.length) return;
  const totals = Array.from({ length: count }, (_, c) =>
    series.reduce((sum, s) => sum + Math.abs(s.values[c] ?? 0), 0),
  );
  const value = (s: number, c: number) => {
    const v = series[s]?.values[c] ?? 0;
    return percent ? (totals[c] ? v / (totals[c] ?? 1) : 0) : v;
  };
  // The value at each series' top: stacked from the ones before.
  const top = (s: number, c: number) => {
    if (!stacked) return value(s, c);
    let sum = 0;
    for (let i = 0; i <= s; i++) sum += value(i, c);
    return sum;
  };
  let min = 0;
  let max = 0;
  for (let s = 0; s < series.length; s++)
    for (let c = 0; c < count; c++) {
      const v = top(s, c);
      min = Math.min(min, v);
      max = Math.max(max, v);
    }
  if (percent) max = Math.min(1, max);
  const axis = scale(
    min,
    max,
    Math.max(3, Math.round((horizontal ? area.w : area.h) / 60)),
    !percent,
  );

  ctx.font = `${small}px ${font}`;
  const labelWidth = Math.max(...axis.values.map((v) => ctx.measureText(label(v, percent)).width));
  const categoryWidth = Math.max(0, ...chart.categories.map((c) => ctx.measureText(c).width));
  const plot: Rect = horizontal
    ? {
        x: area.x + Math.min(area.w / 3, categoryWidth + 8),
        y: area.y,
        w: area.w - Math.min(area.w / 3, categoryWidth + 8),
        h: area.h - small * 1.6,
      }
    : {
        x: area.x + labelWidth + 8,
        y: area.y,
        w: area.w - labelWidth - 8,
        h: area.h - small * 1.6,
      };
  if (plot.w <= 0 || plot.h <= 0) return;
  const toV = (v: number) =>
    horizontal
      ? plot.x + ((v - axis.lo) / (axis.hi - axis.lo)) * plot.w
      : plot.y + plot.h - ((v - axis.lo) / (axis.hi - axis.lo)) * plot.h;

  // Gridlines and value labels.
  ctx.lineWidth = 1;
  ctx.strokeStyle = gridColor;
  ctx.fillStyle = textColor;
  for (const v of axis.values) {
    const p = Math.round(toV(v)) + 0.5;
    ctx.beginPath();
    if (horizontal) {
      ctx.moveTo(p, plot.y);
      ctx.lineTo(p, plot.y + plot.h);
      ctx.stroke();
      ctx.textAlign = 'center';
      ctx.fillText(label(v, percent), p, plot.y + plot.h + small * 0.8);
    } else {
      ctx.moveTo(plot.x, p);
      ctx.lineTo(plot.x + plot.w, p);
      ctx.stroke();
      ctx.textAlign = 'right';
      ctx.fillText(label(v, percent), plot.x - 6, p);
    }
  }
  // The value axis' own line, when the lines are plain.
  if (chart.plainLines) {
    ctx.beginPath();
    if (horizontal) {
      const y = Math.round(plot.y + plot.h) + 0.5;
      ctx.moveTo(plot.x, y);
      ctx.lineTo(plot.x + plot.w, y);
    } else {
      const x = Math.round(plot.x) + 0.5;
      ctx.moveTo(x, plot.y);
      ctx.lineTo(x, plot.y + plot.h);
    }
    ctx.stroke();
  }
  // Category labels.
  const band = (horizontal ? plot.h : plot.w) / count;
  const at = (c: number) =>
    horizontal ? plot.y + band * (count - 1 - c) + band / 2 : plot.x + band * c + band / 2;
  ctx.fillStyle = textColor;
  for (let c = 0; c < count; c++) {
    const text = chart.categories[c] ?? String(c + 1);
    if (horizontal) {
      ctx.textAlign = 'right';
      ctx.fillText(text, plot.x - 6, at(c), Math.max(0, plot.x - area.x - 8));
    } else {
      ctx.textAlign = 'center';
      ctx.fillText(text, at(c), plot.y + plot.h + small * 0.8, band);
    }
  }
  const zero = toV(Math.max(axis.lo, Math.min(axis.hi, 0)));
  const colors = series.map((s, i) => seriesColor(chart, i, series.length, s.color));

  if (bars) {
    // Each column's width from the gap between categories and the series' overlap, both in
    // percent of a column's width.
    const overlap = stacked ? 1 : chart.overlap / 100;
    const across = stacked ? 1 : series.length - (series.length - 1) * overlap;
    const each = band / (across + chart.gapWidth / 100);
    const inner = each * across;
    for (let s = 0; s < series.length; s++)
      for (let c = 0; c < count; c++) {
        const raw = series[s]?.values[c];
        if (raw === undefined || raw === null) continue;
        const end = toV(top(s, c));
        const start = stacked ? toV(top(s, c) - value(s, c)) : zero;
        const offset = stacked ? -inner / 2 : -inner / 2 + each * (1 - overlap) * s;
        ctx.fillStyle = colors[s] ?? '#888';
        if (horizontal) {
          const y = at(c) + offset;
          ctx.fillRect(Math.min(start, end), y, Math.abs(end - start), each);
        } else {
          const x = at(c) + offset;
          ctx.fillRect(x, Math.min(start, end), each, Math.abs(end - start));
        }
      }
  } else {
    // Lines and areas, the last series drawn first for areas so the first is in front.
    const order =
      chart.kind === 'area' && !stacked ? [...series.keys()].toReversed() : [...series.keys()];
    for (const s of stacked && chart.kind === 'area' ? [...series.keys()].toReversed() : order) {
      const points: [number, number][] = [];
      for (let c = 0; c < count; c++) {
        const raw = series[s]?.values[c];
        if ((raw === undefined || raw === null) && chart.kind === 'line') continue;
        points.push([at(c), toV(top(s, c))]);
      }
      if (!points.length) continue;
      ctx.beginPath();
      points.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
      if (chart.kind === 'area') {
        const base: [number, number][] = [];
        for (let c = count - 1; c >= 0; c--)
          base.push([at(c), stacked && s > 0 ? toV(top(s - 1, c)) : zero]);
        for (const [x, y] of base) ctx.lineTo(x, y);
        ctx.closePath();
        ctx.fillStyle = colors[s] ?? '#888';
        // oxlint-disable-next-line unicorn/no-array-fill-with-reference-type -- a canvas's fill
        ctx.fill();
      } else {
        ctx.strokeStyle = colors[s] ?? '#888';
        ctx.lineWidth = Math.max(1.5, small / 5);
        ctx.lineJoin = 'round';
        ctx.lineCap = 'round';
        ctx.stroke();
        if (chart.markers)
          for (const [x, y] of points) {
            ctx.beginPath();
            ctx.arc(x, y, Math.max(2.5, small / 4), 0, Math.PI * 2);
            ctx.fillStyle = colors[s] ?? '#888';
            // oxlint-disable-next-line unicorn/no-array-fill-with-reference-type -- a canvas's fill
            ctx.fill();
          }
      }
    }
  }
  // The category axis line.
  ctx.strokeStyle = gridColor;
  ctx.lineWidth = 1;
  ctx.beginPath();
  if (horizontal) {
    ctx.moveTo(Math.round(zero) + 0.5, plot.y);
    ctx.lineTo(Math.round(zero) + 0.5, plot.y + plot.h);
  } else {
    ctx.moveTo(plot.x, Math.round(zero) + 0.5);
    ctx.lineTo(plot.x + plot.w, Math.round(zero) + 0.5);
  }
  ctx.stroke();
}

function paintScatter(ctx: Ctx, chart: ChartView, area: Rect, look: Look) {
  const { font, small, textColor, gridColor } = look;
  const xs = chart.categories.map((c) => Number(c));
  const all = chart.series.flatMap((s) => s.values.filter((v): v is number => v != null));
  if (!all.length) return;
  const xValid = xs.filter((x) => Number.isFinite(x));
  const xAxis = scale(Math.min(0, ...xValid), Math.max(...xValid, 1), Math.max(3, area.w / 80));
  const yAxis = scale(Math.min(0, ...all), Math.max(...all), Math.max(3, area.h / 60));
  ctx.font = `${small}px ${font}`;
  const lw = Math.max(...yAxis.values.map((v) => ctx.measureText(label(v, false)).width));
  const plot = { x: area.x + lw + 8, y: area.y, w: area.w - lw - 8, h: area.h - small * 1.6 };
  if (plot.w <= 0 || plot.h <= 0) return;
  const px = (v: number) => plot.x + ((v - xAxis.lo) / (xAxis.hi - xAxis.lo)) * plot.w;
  const py = (v: number) => plot.y + plot.h - ((v - yAxis.lo) / (yAxis.hi - yAxis.lo)) * plot.h;
  ctx.strokeStyle = gridColor;
  ctx.fillStyle = textColor;
  ctx.lineWidth = 1;
  for (const v of yAxis.values) {
    const y = Math.round(py(v)) + 0.5;
    ctx.beginPath();
    ctx.moveTo(plot.x, y);
    ctx.lineTo(plot.x + plot.w, y);
    ctx.stroke();
    ctx.textAlign = 'right';
    ctx.fillText(label(v, false), plot.x - 6, y);
  }
  for (const v of xAxis.values) {
    ctx.textAlign = 'center';
    ctx.fillText(label(v, false), px(v), plot.y + plot.h + small * 0.8);
  }
  chart.series.forEach((s, i) => {
    ctx.fillStyle = seriesColor(chart, i, chart.series.length, s.color);
    s.values.forEach((v, c) => {
      const x = xs[c] ?? c + 1;
      if (v == null || !Number.isFinite(x)) return;
      ctx.beginPath();
      ctx.arc(px(x), py(v), Math.max(3, small / 3.5), 0, Math.PI * 2);
      // oxlint-disable-next-line unicorn/no-array-fill-with-reference-type -- a canvas's fill
      ctx.fill();
    });
  });
}
