// A pie or doughnut of a chart's first series, from twelve o'clock, clockwise: a slice per
// label, labelled (its share, value or label) as the spec says, with the hole it sets.

import type { ReactNode } from 'react';

import {
  formatValue,
  INK,
  isNumber,
  MUTED,
  type PlotProps,
  SERIES_COLORS,
  textWidth,
} from './look.ts';

export function Pie({ spec, data, box, labels, hover, onHover, formats }: PlotProps) {
  const values = data.series[0]?.values ?? [];
  const total = values.reduce<number>((sum, v) => sum + (isNumber(v) && v > 0 ? v : 0), 0);
  const cx = (box.left + box.right) / 2;
  const cy = (box.top + box.bottom) / 2;
  const r = Math.max(0, Math.min(box.right - box.left, box.bottom - box.top) / 2 - 4);
  if (total <= 0 || r <= 0) {
    return (
      <text x={cx} y={cy} textAnchor="middle" fontSize={13} fill={MUTED}>
        No data
      </text>
    );
  }
  const hole = spec.hole ?? (spec.kind === 'doughnut' ? 50 : 0);
  const inner = (r * hole) / 100;
  const point = (a: number, radius: number) =>
    [cx + radius * Math.sin(a), cy - radius * Math.cos(a)] as const;
  const labelOf = (v: number, share: number, i: number) => {
    switch (spec.pieLabel ?? 'percent') {
      case 'none':
        return '';
      case 'value':
        return formatValue(v, formats.series[0]);
      case 'label':
        return labels[i] ?? '';
      case 'percent':
        return `${(share * 100).toFixed(1)}%`;
    }
  };
  let angle = 0;
  const slices: ReactNode[] = [];
  values.forEach((v, i) => {
    if (!isNumber(v) || v <= 0) return;
    const sweep = (v / total) * Math.PI * 2;
    const start = angle;
    angle += sweep;
    const color = SERIES_COLORS[i % SERIES_COLORS.length] ?? INK;
    const large = sweep > Math.PI ? 1 : 0;
    let d: string;
    if (sweep >= Math.PI * 2 - 1e-9) {
      // One slice is a whole circle (two arcs: one arc cannot end where it starts).
      d = `M${cx} ${cy - r}A${r} ${r} 0 1 1 ${cx} ${cy + r}A${r} ${r} 0 1 1 ${cx} ${cy - r}Z`;
      if (inner > 0)
        d += `M${cx} ${cy - inner}A${inner} ${inner} 0 1 0 ${cx} ${cy + inner}A${inner} ${inner} 0 1 0 ${cx} ${cy - inner}Z`;
    } else {
      const [x0, y0] = point(start, r);
      const [x1, y1] = point(angle, r);
      if (inner > 0) {
        const [x2, y2] = point(angle, inner);
        const [x3, y3] = point(start, inner);
        d = `M${x0} ${y0}A${r} ${r} 0 ${large} 1 ${x1} ${y1}L${x2} ${y2}A${inner} ${inner} 0 ${large} 0 ${x3} ${y3}Z`;
      } else {
        d = `M${cx} ${cy}L${x0} ${y0}A${r} ${r} 0 ${large} 1 ${x1} ${y1}Z`;
      }
    }
    const mid = start + sweep / 2;
    const [tx, ty] = point(mid, inner > 0 ? (r + inner) / 2 : r * 0.62);
    const share = v / total;
    const label = labels[i] ?? '';
    const text = labelOf(v, share, i);
    // A label is written only where its slice has room for it.
    const room = sweep * (inner > 0 ? (r + inner) / 2 : r * 0.62);
    slices.push(
      <g key={i}>
        <path
          d={d}
          fill={color}
          stroke="#ffffff"
          strokeWidth={1}
          fillRule="evenodd"
          role="img"
          aria-label={`${label}: ${formatValue(v, formats.series[0])}`}
          opacity={hover && hover.point !== i ? 0.85 : 1}
          onPointerEnter={() => onHover?.({ series: 0, point: i, x: tx, y: ty })}
        />
        {text !== '' && share >= 0.04 && textWidth(text, 11) <= Math.max(room, 28) + 12 ? (
          <text
            x={tx}
            y={ty + 4}
            textAnchor="middle"
            fontSize={11}
            fill="#ffffff"
            pointerEvents="none"
          >
            {text}
          </text>
        ) : null}
      </g>,
    );
  });
  return <g>{slices}</g>;
}
