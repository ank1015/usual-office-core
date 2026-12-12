// Small line glyphs for the prototype player and the connectors' badges, drawn in
// `currentColor` on a 16 × 16 grid.

const PATHS = {
  back: 'M10 3.5 5.5 8l4.5 4.5',
  forward: 'M6 3.5 10.5 8 6 12.5',
  restart: 'M3.5 8a4.5 4.5 0 1 0 1.4-3.3M3.5 2.5v2.7h2.7',
  hotspots: 'M3 3h4v4H3zM9 9h4v4H9zM10.5 3.5l2 2M12.5 3.5l-2 2',
  scaling: 'M2.5 6V2.5H6M10 2.5h3.5V6M13.5 10v3.5H10M6 13.5H2.5V10',
  comment: 'M3 3.5h10v7H7l-3 2.5v-2.5H3z',
  window: 'M7 3H3v10h10V9M9.5 2.5h4v4M13.5 2.5 8 8',
  close: 'M4 4l8 8M12 4l-8 8',
  arrowLeft: 'M13 8H3.5M7 4.5 3.5 8 7 11.5',
  arrowRight: 'M3 8h9.5M9 4.5l3.5 3.5L9 11.5',
  arrowDown: 'M8 3v9.5M4.5 9 8 12.5 11.5 9',
  external: 'M7 3.5H3.5v9h9V9M9.5 2.5h4v4M13.5 2.5 8 8',
  boxedX: 'M3 3h10v10H3zM5.5 5.5l5 5M10.5 5.5l-5 5',
  plus: 'M8 3v10M3 8h10',
  minus: 'M3 8h10',
  play: 'M5 3.5v9l7-4.5z',
  chevron: 'M5 6.5 8 9.5l3-3',
  check: 'M3.5 8.5 6.5 11.5l6-7',
} as const;

export type GlyphName = keyof typeof PATHS;

export function Glyph({ name, size = 16 }: { name: GlyphName; size?: number }) {
  return (
    <svg
      className="proto-glyph"
      width={size}
      height={size}
      viewBox="0 0 16 16"
      aria-hidden="true"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.25"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={PATHS[name]} />
    </svg>
  );
}
