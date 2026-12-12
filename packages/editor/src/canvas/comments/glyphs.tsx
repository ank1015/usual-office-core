// The comment parts' glyphs, drawn in `currentColor` on a 16 × 16 grid.

const PATHS = {
  more: 'M3.5 8h.01M8 8h.01M12.5 8h.01',
  resolve: 'M8 14A6 6 0 1 0 8 2a6 6 0 0 0 0 12zM5.5 8.2l1.8 1.8 3.3-3.6',
  reopen: 'M3.5 8a4.5 4.5 0 1 0 1.4-3.3M3.5 2.5v2.7h2.7',
  send: 'M8 13V3M3.5 7.5 8 3l4.5 4.5',
  agent: 'M4.5 6.5h7v6h-7zM8 6.5V4.5M6.5 9.5h.01M9.5 9.5h.01M3 9.5h1.5M11.5 9.5H13',
  close: 'M4 4l8 8M12 4l-8 8',
} as const;

export type CommentGlyphName = keyof typeof PATHS;

export function CommentGlyph({ name, size = 16 }: { name: CommentGlyphName; size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      aria-hidden="true"
      fill="none"
      stroke="currentColor"
      strokeWidth={name === 'more' ? 2 : 1.2}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={PATHS[name]} />
    </svg>
  );
}
