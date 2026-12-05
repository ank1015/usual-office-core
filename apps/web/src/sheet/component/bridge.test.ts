import { type Component, Workbook } from '@usual-office/core';
import { describe, expect, test } from 'vitest';

import {
  buildClearRangeOp,
  buildSetCellOp,
  buildSetCellsOps,
  buildSrcDoc,
  COMPONENT_CSP,
  createRateLimiter,
  dataUrlForImage,
  MAX_WRITE_BATCH,
  readCellByAddress,
  readDataRange,
  resolveRangeAddress,
} from './bridge.ts';

describe('sheet component bridge', () => {
  test('buildSrcDoc embeds strict offline CSP, escapes meta, and includes component HTML', () => {
    const component: Component = {
      id: 'c1',
      title: 'Sales </script><img onerror=1>',
      placement: {
        type: 'inRange',
        range: { startRow: 0, startCol: 0, endRow: 3, endCol: 3 },
      },
      html: '<svg><circle r="10"/></svg>',
    };
    const doc = buildSrcDoc(component, {
      id: component.id,
      title: component.title,
      sheet: 'sheet-1',
      range: component.placement.range,
      width: 300,
      height: 120,
    });
    expect(doc).toContain(`content="${COMPONENT_CSP}"`);
    expect(doc).toContain("default-src 'none'");
    expect(doc).toContain('<svg><circle r="10"/></svg>');
    expect(doc).not.toContain('Sales </script>');
    expect(doc).toContain('\\u003c/script\\u003e');
  });

  test('reads cells by address, resolves cross-sheet cells, and builds write ops', () => {
    using wb = Workbook.create();
    const sheet = wb.sheets()[0]?.id ?? 'sheet-1';
    wb.apply({ type: 'addSheet', id: 's2', name: 'Metrics' });
    wb.apply({ type: 'setCell', sheet, row: 0, col: 0, input: '10' });
    wb.apply({ type: 'setCell', sheet, row: 0, col: 1, input: '=A1*2' });
    wb.apply({ type: 'setCell', sheet: 's2', row: 1, col: 0, input: 'OK' });

    const host = { workbook: wb, sheet, sheets: wb.sheets() };
    const rows = readDataRange(wb, resolveRangeAddress(host, 'A1:B1'));
    expect(rows[0]?.map((cell) => cell.display)).toEqual(['10', '20']);

    const remote = readCellByAddress(host, 'Metrics!A2');
    expect(remote.snapshot.display).toBe('OK');
    expect(remote.source.sheet).toBe('s2');

    expect(buildSetCellOp(host, 'B2', '42')).toEqual({
      type: 'setCell',
      sheet,
      row: 1,
      col: 1,
      input: '42',
    });

    expect(buildClearRangeOp(host, 'A1:B2')).toEqual({
      type: 'clearCells',
      sheet,
      ranges: [{ startRow: 0, startCol: 0, endRow: 1, endCol: 1 }],
    });

    expect(resolveRangeAddress(host, 'Metrics!A1:B2').sheet).toBe('s2');

    const tooMany = Array.from({ length: MAX_WRITE_BATCH + 1 }, () => ({
      cell: 'A1',
      input: '1',
    }));
    expect(() => buildSetCellsOps(host, tooMany)).toThrow(/At most/);
  });

  test('rate limiter enforces window cap and recovers after window passes', () => {
    const allow = createRateLimiter(2, 1000);
    expect(allow(100)).toBe(true);
    expect(allow(200)).toBe(true);
    expect(allow(300)).toBe(false);
    expect(allow(1101)).toBe(true);
  });

  test('dataUrlForImage formats base64 data URLs', () => {
    expect(dataUrlForImage({ format: 'png', bytes: 'AAAA' })).toBe('data:image/png;base64,AAAA');
    expect(dataUrlForImage({ format: 'ico', bytes: 'BBBB' })).toBe('data:image/x-icon;base64,BBBB');
  });
});
