// The token kinds' glyphs and a colour swatch, drawn in `currentColor` on a 16 × 16 grid.
import type { TokenKind } from '@usual-office/core/canvas';

const PATHS: Record<TokenKind | 'tick' | 'chevron' | 'reset' | 'more', string> = {
  color: 'M8 2.5c2.5 3 4 5.2 4 7a4 4 0 0 1-8 0c0-1.8 1.5-4 4-7z',
  opacity: 'M3 3h10v10H3zM3 13 13 3M3 8l5-5M8 13l5-5',
  radius: 'M3 13V8a5 5 0 0 1 5-5h5',
  spacing: 'M3 3v10M13 3v10M5.5 8h5M7 6.5 5.5 8 7 9.5M9 6.5l1.5 1.5L9 9.5',
  container: 'M2.5 4.5h11v7h-11zM5 7h6M5 9h4',
  breakpoint: 'M2.5 3.5h7v7h-7zM11.5 6.5h2v6h-4v-2',
  fontFamily: 'M3.5 12.5 7 3.5h1l3.5 9M5 9h5',
  fontWeight: 'M4.5 3.5h4a2.3 2.3 0 0 1 0 4.5h-4zM4.5 8h4.5a2.3 2.3 0 0 1 0 4.5H4.5z',
  fontSize: 'M2.5 5V3.5h6V5M5.5 3.5v9M9.5 8V7h4v1M11.5 7v5.5',
  lineHeight: 'M7 4h6.5M7 8h6.5M7 12h6.5M3.5 3v10M2 4.5 3.5 3 5 4.5M2 11.5 3.5 13 5 11.5',
  letterSpacing: 'M2.5 3v10M13.5 3v10M5 11l3-7 3 7M6 9h4',
  tick: 'M3.5 8.5 6.5 11.5 12.5 4.5',
  chevron: 'M6 4l4 4-4 4',
  reset: 'M3.5 8a4.5 4.5 0 1 0 1.4-3.3M3.5 2.5v2.7h2.7',
  more: 'M3.5 8h.01M8 8h.01M12.5 8h.01',
};

export type TokenGlyphName = keyof typeof PATHS;

export function TokenGlyph({ name, size = 16 }: { name: TokenGlyphName; size?: number }) {
  return (
    <svg
      className="tk-glyph"
      width={size}
      height={size}
      viewBox="0 0 16 16"
      aria-hidden="true"
      fill="none"
      stroke="currentColor"
      strokeWidth={name === 'more' ? 2 : 1.1}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={PATHS[name]} />
    </svg>
  );
}

/** A colour's swatch: its colour over a checkerboard, so translucent ones read. */
export function Swatch({ color }: { color: string }) {
  return (
    <span className="tk-swatch" aria-hidden="true">
      <span style={{ background: color }} />
    </span>
  );
}
