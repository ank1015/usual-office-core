import { describe, expect, it } from 'vitest';
import {
  anchors,
  constrain45,
  deleteAnchors,
  insertAnchor,
  moveAnchors,
  moveHandle,
  nearestOnPath,
  savePath,
} from './pathEdit.ts';
import {
  formatNumber,
  parsePath,
  parseTransform,
  pathBounds,
  shapeSubpaths,
  writePath,
} from './svgPath.ts';

describe('CANVAS-EDIT-035 path grammar', () => {
  it('reads compact arc flags as one subpath of two cubics', () => {
    const subs = parsePath('M0 0 a10 10 0 00 20 0');
    expect(subs).toHaveLength(1);
    expect(subs[0]?.segments.map((s) => s.kind)).toEqual(['C', 'C']);
    const end = subs[0]?.segments[1]?.to;
    expect(end?.x).toBeCloseTo(20);
    expect(end?.y).toBeCloseTo(0);
  });

  it('writes M0 0L10 10 back unchanged', () => {
    expect(writePath(parsePath('M0 0L10 10'))).toBe('M0 0L10 10');
  });

  it('follows relative commands, the implicit lineto, H, V, S, Q, T and Z', () => {
    expect(writePath(parsePath('m10 10 5 0 h5 v5 z'))).toBe('M10 10L15 10L20 10L20 15Z');
    const q = parsePath('M0 0Q10 10 20 0T40 0');
    expect(q[0]?.segments).toHaveLength(2);
    expect(q[0]?.segments[1]).toMatchObject({ kind: 'C', to: { x: 40, y: 0 } });
    const s = parsePath('M0 0C0 10 10 10 10 0S20 -10 20 0');
    expect(s[0]?.segments[1]).toMatchObject({ c1: { x: 10, y: -10 } });
  });

  it('writes at most 3 decimals, no trailing zeros', () => {
    expect(formatNumber(1.23456)).toBe('1.235');
    expect(formatNumber(2.5)).toBe('2.5');
    expect(formatNumber(-0.0001)).toBe('0');
  });

  it('turns shapes into subpaths and parses transform lists with units', () => {
    expect(writePath(shapeSubpaths('rect', { x: '0', y: '0', width: '10', height: '5' }))).toBe(
      'M0 0L10 0L10 5L0 5Z',
    );
    expect(shapeSubpaths('circle', { cx: '5', cy: '5', r: '5' })[0]?.segments).toHaveLength(4);
    expect(writePath(shapeSubpaths('polygon', { points: '0,0 10,0 5,5' }))).toBe('M0 0L10 0L5 5Z');
    expect(
      shapeSubpaths('rect', { width: '50%', height: '10' }, { width: 200, height: 100 })[0]
        ?.segments[0],
    ).toEqual({
      kind: 'L',
      to: { x: 100, y: 0 },
    });
    expect(parseTransform('translate(10px, 1in) scale(2)')).toEqual([2, 0, 0, 2, 10, 96]);
    const r = parseTransform('rotate(90 10 10)');
    expect(r[4]).toBeCloseTo(20);
    expect(r[5]).toBeCloseTo(0);
  });

  it('bounds a curve by its extrema', () => {
    const b = pathBounds(parsePath('M0 0C0 10 10 10 10 0'));
    expect(b?.height).toBeCloseTo(7.5);
  });
});

describe('CANVAS-EDIT-036 path editing', () => {
  const line = parsePath('M0 0L10 0L10 10');

  it('lists anchors, and a closed path shares its start', () => {
    expect(anchors(line)).toHaveLength(3);
    expect(anchors(parsePath('M0 0L10 0L0 10Z'))).toHaveLength(3);
  });

  it('moves anchors with their handles, and mirrors handles unless freed', () => {
    const moved = moveAnchors(parsePath('M0 0C0 5 5 10 10 10'), [{ sub: 0, index: 1 }], 5, 0);
    expect(moved[0]?.segments[0]).toMatchObject({ c2: { x: 10, y: 10 }, to: { x: 15, y: 10 } });
    const curve = parsePath('M0 0C0 5 5 10 10 10C15 10 20 5 20 0');
    const mirrored = moveHandle(curve, { sub: 0, index: 1 }, 'in', { x: 0, y: 10 }, false);
    expect(mirrored[0]?.segments[1]).toMatchObject({ c1: { x: 20, y: 10 } });
    const free = moveHandle(curve, { sub: 0, index: 1 }, 'in', { x: 0, y: 10 }, true);
    expect(free[0]?.segments[1]).toMatchObject({ c1: { x: 15, y: 10 } });
  });

  it('adds an anchor on the outline without changing its shape', () => {
    const curve = parsePath('M0 0C0 10 10 10 10 0');
    const hit = nearestOnPath(curve, { x: 5, y: 7.5 });
    expect(hit?.distance).toBeLessThan(0.01);
    const split = insertAnchor(curve, 0, hit?.segment ?? 0, hit?.t ?? 0.5);
    expect(split[0]?.segments).toHaveLength(2);
    expect(pathBounds(split)?.height).toBeCloseTo(7.5);
  });

  it('removes anchors, keeping at least two per subpath', () => {
    expect(writePath(deleteAnchors(line, [{ sub: 0, index: 1 }]))).toBe('M0 0L10 10');
    expect(
      deleteAnchors(line, [
        { sub: 0, index: 1 },
        { sub: 0, index: 2 },
      ]),
    ).toEqual(line);
    const two = parsePath('M0 0L10 0M20 0L30 0L40 0');
    expect(deleteAnchors(two, [{ sub: 0, index: 0 }])).toHaveLength(1);
  });

  it('constrains to 45°', () => {
    const p = constrain45({ x: 0, y: 0 }, { x: 10, y: 9 });
    expect(p.x).toBeCloseTo(p.y);
  });

  it('saves a path grown outward 20 px so it renders in the same place', () => {
    // A 100 × 50 svg at (10, 20) drawing user units 1:1, stroke 2.
    const grown = parsePath('M0 0L120 50');
    const save = savePath(grown, [1, 0, 0, 1, 0, 0], { x: 10, y: 20, width: 100, height: 50 }, 2);
    expect(save?.viewBox).toBe('0 0 122 52');
    expect(save?.d).toBe('M1 1L121 51');
    expect(save?.styles).toEqual({ left: '9px', top: '19px', width: '122px', height: '52px' });
  });
});
