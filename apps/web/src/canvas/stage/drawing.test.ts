import { describe, expect, test } from 'vitest';

import { at45, drawingMarkup, drawnBox, intoFrame, pathBox, pathD } from './drawing.ts';

describe('[CANVAS-STAGE-008] drawing', () => {
  test('a drawn box runs from the press to the pointer, Shift square, whole px', () => {
    expect(drawnBox({ x: 10, y: 10 }, { x: 0.4, y: 40.6 }, false)).toEqual({
      x: 0,
      y: 10,
      width: 10,
      height: 31,
    });
    expect(drawnBox({ x: 0, y: 0 }, { x: -20, y: 5 }, true)).toEqual({
      x: -20,
      y: 0,
      width: 20,
      height: 20,
    });
  });

  test('a shape is placed in a frame’s own px, through its rotation', () => {
    const frame = { x: 100, y: 100, width: 200, height: 100, rotation: 0 };
    expect(intoFrame({ x: 120, y: 130, width: 10, height: 10 }, frame)).toEqual({
      x: 20,
      y: 30,
      width: 10,
      height: 10,
    });
    // Turned a half turn, the page's top-left corner of the frame is its bottom-right.
    expect(
      intoFrame({ x: 100, y: 100, width: 10, height: 10 }, { ...frame, rotation: 180 }),
    ).toEqual({
      x: 190,
      y: 90,
      width: 10,
      height: 10,
    });
  });

  test('the markup is CANVAS-EDIT-025’s, the text escaped, dark pages in light ink', () => {
    const rect = drawingMarkup('rectangle', { x: 1, y: 2, width: 3, height: 4 });
    expect(rect).toContain('data-uo-drawing="rectangle"');
    expect(rect).toContain('left: 1px; top: 2px; width: 3px; height: 4px;');
    const text = drawingMarkup(
      'text',
      { x: 0, y: 0, width: 10, height: 10 },
      { text: '<b>&', dark: true },
    );
    expect(text).toContain('&lt;b&gt;&amp;');
    expect(text).toContain('#f2f2f2');
    expect(
      drawingMarkup('ellipse', { x: 0, y: 0, width: 1, height: 1 }, { inset: true }),
    ).toContain('inset: 0');
  });
});

describe('[CANVAS-STAGE-009] the pen', () => {
  const anchors = [
    { at: { x: 10, y: 10 } },
    { at: { x: 110, y: 10 } },
    { at: { x: 60, y: 60.123 } },
  ];

  test('d is absolute M, L and C relative to the box, at most 2 decimals, Z when closed', () => {
    const box = pathBox(anchors);
    expect(box).toEqual({ x: 8, y: 8, width: 104, height: 55 });
    expect(pathD(anchors, false, box)).toBe('M 2 2 L 102 2 L 52 52.12');
    expect(pathD(anchors, true, box)).toBe('M 2 2 L 102 2 L 52 52.12 Z');
    const curved = [{ at: { x: 0, y: 0 }, out: { x: 10, y: 0 } }, { at: { x: 20, y: 20 } }];
    expect(pathD(curved, false, { x: 0, y: 0 })).toBe('M 0 0 C 10 0 20 20 20 20');
  });

  test('Shift keeps a segment at a multiple of 45°', () => {
    const p = at45({ x: 0, y: 0 }, { x: 10, y: 9 });
    expect(p.x).toBeCloseTo(p.y);
    expect(Math.hypot(p.x, p.y)).toBeCloseTo(Math.hypot(10, 9));
  });
});
