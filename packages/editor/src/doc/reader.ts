export const LINE_FOCUS = { off: 0, one: 1, three: 3, five: 5 } as const;
export type LineFocus = keyof typeof LINE_FOCUS;

export function focusedLines(start: number, total: number, count: number) {
  const first = Math.max(0, Math.min(start, total - count));
  return { start: first, end: Math.min(total, first + count) };
}
