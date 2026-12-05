import type { DocPage, DocPageChanges } from '@usual-office/core';

import { fail } from './fail.ts';

const PAPERS = {
  Letter: [612, 792],
  Legal: [612, 1008],
  A4: [(210 * 72) / 25.4, (297 * 72) / 25.4],
} as const;

export function pageOf(page: DocPage) {
  const width = Math.min(page.width, page.height);
  const height = Math.max(page.width, page.height);
  const named = Object.entries(PAPERS).find(
    ([, [w, h]]) => Math.abs(width - w) < 0.01 && Math.abs(height - h) < 0.01,
  );
  return {
    columns: page.columns ?? { count: 1, spacing: 36 },
    size: named?.[0] ?? { width, height },
    orientation: page.width > page.height ? 'landscape' : 'portrait',
    margins: page.margins,
    color: page.color ?? null,
  };
}

export function pageChanges(page: DocPage, options: Record<string, unknown>): DocPageChanges {
  const { size, orientation, margins, color } = options;
  const changes: DocPageChanges = {};
  if (size !== undefined || orientation !== undefined) {
    if (orientation !== undefined && orientation !== 'portrait' && orientation !== 'landscape') {
      fail('Page orientation is "portrait" or "landscape".');
    }
    const landscape =
      orientation === undefined ? page.width > page.height : orientation === 'landscape';
    let width = Math.min(page.width, page.height);
    let height = Math.max(page.width, page.height);
    if (typeof size === 'string' && Object.hasOwn(PAPERS, size)) {
      [width, height] = PAPERS[size as keyof typeof PAPERS];
    } else if (size !== undefined) {
      if (
        size === null ||
        typeof size !== 'object' ||
        !('width' in size) ||
        !('height' in size) ||
        typeof size.width !== 'number' ||
        typeof size.height !== 'number' ||
        size.width > size.height
      ) {
        fail(
          'Page size is "Letter", "Legal", "A4" or { width, height } in points, in portrait order.',
        );
      }
      ({ width, height } = size);
    }
    changes.width = landscape ? height : width;
    changes.height = landscape ? width : height;
  }
  if (margins !== undefined) {
    if (margins === null || typeof margins !== 'object' || Array.isArray(margins)) {
      fail('Page margins are { top, right, bottom, left } in points.');
    }
    const next = { ...page.margins };
    for (const [edge, value] of Object.entries(margins as Record<string, unknown>)) {
      if (!Object.hasOwn(next, edge) || typeof value !== 'number') {
        fail('Page margins are { top, right, bottom, left } in points.');
      }
      next[edge as keyof typeof next] = value;
    }
    changes.margins = next;
  }
  const columns = options['columns'];
  if (columns !== undefined) {
    if (columns === null) changes.columns = null;
    else {
      if (
        typeof columns !== 'object' ||
        !('count' in columns) ||
        !('spacing' in columns) ||
        typeof columns.count !== 'number' ||
        typeof columns.spacing !== 'number'
      )
        fail('Page columns need a count and spacing in points.');
      const { count, spacing } = columns;
      const widths = 'widths' in columns ? columns.widths : undefined;
      const gaps = 'gaps' in columns ? columns.gaps : undefined;
      if (gaps !== undefined && (!Array.isArray(gaps) || !gaps.every((g) => typeof g === 'number')))
        fail('Column gaps must be numbers in points.');
      const line = 'line' in columns ? columns.line : undefined;
      if (
        widths !== undefined &&
        (!Array.isArray(widths) || !widths.every((w) => typeof w === 'number'))
      )
        fail('Column widths must be numbers in points.');
      if (line !== undefined && typeof line !== 'boolean')
        fail('Line between columns must be true or false.');
      changes.columns = {
        count,
        spacing,
        ...(widths !== undefined && { widths }),
        ...(gaps !== undefined && { gaps }),
        ...(line !== undefined && { line }),
      };
    }
  }
  if (color !== undefined) {
    if (color !== null && typeof color !== 'string') fail('Page color is hex text or null.');
    changes.color = color;
  }
  return changes;
}

export const textWidth = (page: DocPage) => page.width - page.margins.left - page.margins.right;
