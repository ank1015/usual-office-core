import type { DocColumns, DocPage } from '@usual-office/core/docs';
import type { CSSProperties } from 'react';

export const oneColumn: DocColumns = { count: 1, spacing: 36 };

export function textColumns(page: DocPage, setup = page.columns ?? oneColumn) {
  const available =
    page.width -
    page.margins.left -
    page.margins.right -
    (setup.gaps?.reduce((sum, gap) => sum + gap, 0) ?? (setup.count - 1) * setup.spacing);
  const total = setup.widths?.reduce((sum, width) => sum + width, 0) ?? setup.count;
  let left = 0;
  return Array.from({ length: setup.count }, (_, i) => {
    const width = ((setup.widths?.[i] ?? 1) / total) * available;
    const column = { left, width };
    left += width + (setup.gaps?.[i] ?? setup.spacing);
    return column;
  });
}

export type ColumnPosition = {
  left?: number;
  width?: number;
  originY?: number;
  originX?: number;
  page?: number | undefined;
  column?: number | undefined;
  columnTop?: number | undefined;
};

/** The print page supplies its own origin. The editor stacks pages a stride apart. */
export function columnStyle({
  page,
  column,
  columnTop,
  left,
  width,
  originX,
  originY,
}: ColumnPosition): CSSProperties {
  if (width !== undefined)
    return {
      position: 'absolute',
      width,
      left: 'calc(' + (left ?? 0) + 'px + var(--uo-doc-screen, 1) * ' + (originX ?? 0) + 'px)',
      top: 'calc(' + (columnTop ?? 0) + 'px + var(--uo-doc-screen, 1) * ' + (originY ?? 0) + 'px)',
    };
  if (column === undefined) return {};
  return {
    position: 'absolute',
    left: 'var(--doc-column-left-' + column + ')',
    width: 'var(--doc-column-width-' + column + ')',
    top: 'calc(' + (page ?? 0) + ' * var(--uo-doc-page-stride) + ' + (columnTop ?? 0) + 'px)',
  };
}
