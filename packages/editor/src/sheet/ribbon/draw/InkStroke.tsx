import type { Box, Point } from '../insert/geometry.ts';
import type { Ink } from './tools.ts';

export function strokeBounds(points: Point[], width: number) {
  let left = Infinity,
    top = Infinity,
    right = 0,
    bottom = 0;
  const radius = width / 2;
  for (const p of points) {
    left = Math.min(left, p.x - radius);
    top = Math.min(top, p.y - radius);
    right = Math.max(right, p.x + radius);
    bottom = Math.max(bottom, p.y + radius);
  }
  const x = Math.max(0, Math.floor(left)),
    y = Math.max(0, Math.floor(top));
  return {
    x,
    y,
    width: Math.max(1, Math.ceil(right) - x),
    height: Math.max(1, Math.ceil(bottom) - y),
  };
}

export function normalizedPoints(points: Point[], box: Box, rtl: boolean): Ink['points'] {
  return points.map((p) => {
    const x = (p.x - box.x) / box.width;
    return [rtl ? 1 - x : x, (p.y - box.y) / box.height];
  });
}
export function InkStroke({ ink, width, height }: { ink: Ink; width: number; height: number }) {
  const points = ink.points.map(([x, y]) => `${x * width},${y * height}`);
  // A repeated point with a round cap paints a pen tap as a dot.
  const coords = points.length === 1 ? points.concat(points).join(' ') : points.join(' ');
  return (
    <svg
      className="ink-stroke"
      aria-hidden="true"
      width="100%"
      height="100%"
      fill="none"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <polyline
        points={coords}
        stroke={ink.color}
        strokeWidth={ink.width}
        opacity={ink.tool === 'highlighter' ? 0.45 : 1}
      />
      <polyline
        data-ink-hit=""
        points={coords}
        stroke="transparent"
        strokeWidth={Math.max(8, ink.width)}
        pointerEvents="stroke"
      />
    </svg>
  );
}
