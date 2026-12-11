import { describe, expect, test } from 'vitest';

import {
  boxOf,
  GRIPS,
  meets,
  normalAngle,
  onFrame,
  resizeBox,
  resizeTurned,
  rotateTo,
  snapMove,
  type Grip,
  type SnapTargets,
} from './geometry.ts';

const grip = (name: string): Grip => {
  const found = GRIPS.find((g) => g.name === name);
  if (!found) throw new Error(name);
  return found;
};

const none: SnapTargets = { boxes: [], vertical: [], horizontal: [] };

describe('[CANVAS-STAGE-010] hit testing', () => {
  test('a point is on a frame by its turned box', () => {
    const frame = { x: 0, y: 0, width: 200, height: 20, rotation: 90 };
    // Turned a quarter, the frame stands upright about its centre (100, 10).
    expect(onFrame(frame, { x: 100, y: 80 })).toBe(true);
    expect(onFrame(frame, { x: 10, y: 10 })).toBe(false);
    expect(onFrame({ ...frame, rotation: 0 }, { x: 10, y: 10 })).toBe(true);
  });

  test('[CANVAS-STAGE-011] boxes that touch meet', () => {
    const a = { x: 0, y: 0, width: 10, height: 10 };
    expect(meets(a, { x: 10, y: 10, width: 5, height: 5 })).toBe(true);
    expect(meets(a, { x: 11, y: 0, width: 5, height: 5 })).toBe(false);
    expect(boxOf({ x: 10, y: 5 }, { x: 0, y: 20 })).toEqual({ x: 0, y: 5, width: 10, height: 15 });
  });
});

describe('[CANVAS-STAGE-018] snapping', () => {
  const targets: SnapTargets = {
    boxes: [{ x: 300, y: 0, width: 100, height: 100 }],
    vertical: [],
    horizontal: [],
  };

  test('a moved box snaps its edge to another frame within the threshold', () => {
    const moved = snapMove({ x: 195, y: 200, width: 100, height: 50 }, targets, 8);
    expect(moved.dx).toBe(5);
    expect(moved.dy).toBe(0);
    expect(moved.lines).toEqual([{ axis: 'x', at: 300, from: 0, to: 250 }]);
  });

  test('centres snap to centres, and guides count', () => {
    const moved = snapMove({ x: 300, y: 33, width: 100, height: 30 }, targets, 8);
    // The box's middle (48) snaps to the frame's (50).
    expect(moved.dy).toBe(2);
    const guided = snapMove(
      { x: 497, y: 500, width: 20, height: 20 },
      { ...none, vertical: [500] },
      8,
    );
    expect(guided.dx).toBe(3);
    expect(guided.lines[0]).toEqual({ axis: 'x', at: 500, from: 500, to: 520 });
  });

  test('nothing within the threshold: no snap', () => {
    expect(snapMove({ x: 150, y: 150, width: 10, height: 10 }, targets, 8)).toEqual({
      dx: 0,
      dy: 0,
      lines: [],
    });
  });
});

describe('[CANVAS-STAGE-015] resizing', () => {
  const start = { x: 100, y: 100, width: 200, height: 100 };

  test('a corner moves its two edges; the opposite corner stays', () => {
    expect(resizeBox(start, grip('se'), 50, 20).box).toEqual({
      x: 100,
      y: 100,
      width: 250,
      height: 120,
    });
    expect(resizeBox(start, grip('nw'), 50, 20).box).toEqual({
      x: 150,
      y: 120,
      width: 150,
      height: 80,
    });
  });

  test('an edge moves one side', () => {
    expect(resizeBox(start, grip('e'), 30, 999).box).toEqual({
      x: 100,
      y: 100,
      width: 230,
      height: 100,
    });
  });

  test('⇧ keeps the ratio, ⌥ resizes about the centre', () => {
    expect(resizeBox(start, grip('se'), 100, 0, { shift: true }).box).toEqual({
      x: 100,
      y: 100,
      width: 300,
      height: 150,
    });
    expect(resizeBox(start, grip('e'), 20, 0, { alt: true }).box).toEqual({
      x: 80,
      y: 100,
      width: 240,
      height: 100,
    });
  });

  test('sizes stay at least 1 and whole', () => {
    expect(resizeBox(start, grip('se'), -500, -500).box).toMatchObject({ width: 1, height: 1 });
    expect(resizeBox(start, grip('se'), 0.4, 0.6).box).toMatchObject({ width: 200, height: 101 });
  });

  test('a dragged edge snaps', () => {
    const snap = { targets: { ...none, vertical: [305] }, threshold: 8 };
    const { box, lines } = resizeBox(start, grip('e'), 2, 0, { snap });
    expect(box.width).toBe(205);
    expect(lines).toEqual([{ axis: 'x', at: 305, from: 100, to: 200 }]);
  });

  test('a turned frame resizes along its own axes, the opposite corner kept', () => {
    // Turned a half turn, dragging the se grip left and up on the page grows it.
    const box = resizeTurned(start, 180, grip('se'), -50, -20);
    expect(box).toMatchObject({ width: 250, height: 120 });
    // Its nw corner, now at the page's bottom right (300, 200), stays.
    expect(box.x + box.width).toBe(300);
    expect(box.y + box.height).toBe(200);
  });
});

describe('[CANVAS-STAGE-016] rotating', () => {
  test('the angle follows the pointer about the centre; ⇧ snaps to 15°', () => {
    const centre = { x: 0, y: 0 };
    expect(rotateTo(0, centre, { x: 10, y: 0 }, { x: 0, y: 10 })).toBe(90);
    expect(rotateTo(0, centre, { x: 10, y: 0 }, { x: 10, y: 3 }, true)).toBe(15);
    expect(rotateTo(170, centre, { x: 10, y: 0 }, { x: 0, y: 10 })).toBe(-100);
  });

  test('angles are in (−180, 180]', () => {
    expect(normalAngle(180)).toBe(180);
    expect(normalAngle(-180)).toBe(180);
    expect(normalAngle(270)).toBe(-90);
    expect(normalAngle(-360)).toBe(0);
  });
});
