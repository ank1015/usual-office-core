import type { ShownParagraph } from './model.ts';
import type { PageSize } from './pages.ts';

export const INDENT_INCREMENT = 72 / 8;
export type Indent = 'indentLeft' | 'indentFirst' | 'indentRight';
export type Indents = Pick<ShownParagraph, Indent>;

export function markerPosition(key: Indent, page: PageSize, indents: Indents): number {
  if (key === 'indentRight') return page.width - page.margins.right - indents.indentRight;
  const left = page.margins.left + indents.indentLeft;
  return key === 'indentLeft' ? left : left + indents.indentFirst;
}

/** Keep the marker on the paper, reserving room between the first/left edge and right edge. */
export function indentLimits(key: Indent, page: PageSize, indents: Indents) {
  const left = markerPosition('indentLeft', page, indents);
  const first = markerPosition('indentFirst', page, indents);
  const right = markerPosition('indentRight', page, indents);
  const edge = page.width - page.margins.right;
  const limits = {
    indentLeft: [
      Math.max(0, -page.margins.left - indents.indentFirst),
      right - page.margins.left - Math.max(0, indents.indentFirst) - INDENT_INCREMENT,
    ],
    indentFirst: [-left, right - left - INDENT_INCREMENT],
    indentRight: [0, edge - Math.max(left, first) - INDENT_INCREMENT],
  }[key];
  const min = Math.ceil((limits[0] ?? 0) / INDENT_INCREMENT) * INDENT_INCREMENT;
  const max = Math.max(min, Math.floor((limits[1] ?? 0) / INDENT_INCREMENT) * INDENT_INCREMENT);
  return { min, max };
}

export function snapIndent(points: number, { min, max }: { min: number; max: number }): number {
  const stepped = Math.round(points / INDENT_INCREMENT) * INDENT_INCREMENT;
  return Math.max(min, Math.min(max, stepped));
}
