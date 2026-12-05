// A shape of the catalog drawn as SVG, at a size: on the sheet with Excel's default look (the
// Office theme's Accent 1 fill, its darker outline), or as a gallery tile (outlines only).

import { useId } from 'react';

import { isLine, shapeGeometry } from './shapes.ts';

/** Excel's default shape: Accent 1 (#4472c4) filled, outlined in it darker, text white. */
export const SHAPE_FILL = '#4472c4';
export const SHAPE_STROKE = '#2f528f';
export const SHAPE_TEXT = '#ffffff';
/** Excel's default line: Accent 1, 0.75pt. */
export const LINE_STROKE = '#4472c4';

function darker(color: string) {
  const c = [1, 3, 5].map((i) => Number.parseInt(color.slice(i, i + 2), 16));
  if (c.some(Number.isNaN)) return color;
  return `rgb(${c.map((v) => Math.round(v * 0.8)).join(' ')})`;
}

export function ShapeSvg({
  shape,
  width,
  height,
  fill = SHAPE_FILL,
  stroke = SHAPE_STROKE,
  strokeWidth = 1,
  outline = false,
}: {
  shape: string;
  width: number;
  height: number;
  fill?: string | undefined;
  stroke?: string | undefined;
  strokeWidth?: number | undefined;
  /** Outlines only, in the text colour: a gallery tile. */
  outline?: boolean | undefined;
}) {
  const id = useId();
  const geometry = shapeGeometry(shape, width, height);
  const line = isLine(shape);
  const color = outline
    ? 'currentColor'
    : line
      ? stroke === SHAPE_STROKE
        ? LINE_STROKE
        : stroke
      : stroke;
  const marker = `${id}-arrow`;
  return (
    <svg
      className="insert-shape-svg"
      width={Math.max(width, 1)}
      height={Math.max(height, 1)}
      viewBox={`0 0 ${Math.max(width, 0.01)} ${Math.max(height, 0.01)}`}
      overflow="visible"
      aria-hidden="true"
    >
      {geometry.line ? (
        <defs>
          <marker
            id={marker}
            viewBox="0 0 10 10"
            refX="8"
            refY="5"
            markerWidth={outline ? 4 : 6}
            markerHeight={outline ? 4 : 6}
            orient="auto-start-reverse"
          >
            <path d="M0 0L10 5L0 10z" fill={color} />
          </marker>
        </defs>
      ) : null}
      {geometry.parts.map((part, i) => (
        <path
          key={i}
          d={part.d}
          fillRule="evenodd"
          fill={
            outline || part.paint === 'stroke'
              ? 'none'
              : part.paint === 'shade'
                ? darker(fill)
                : fill
          }
          stroke={part.paint === 'plain' && !outline ? 'none' : color}
          strokeWidth={strokeWidth}
          strokeLinejoin="round"
          vectorEffect="non-scaling-stroke"
          markerStart={geometry.line?.start ? `url(#${marker})` : undefined}
          markerEnd={geometry.line?.end ? `url(#${marker})` : undefined}
        />
      ))}
    </svg>
  );
}
