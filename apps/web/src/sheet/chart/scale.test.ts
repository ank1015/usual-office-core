import { expect, test } from 'vitest';

import { lineStartsAtZero, linear, niceScale, niceStep, tickCount } from './scale.ts';

test('steps are 1, 2, 2.5 or 5 times a power of ten', () => {
  expect(niceStep(100, 5)).toBe(20);
  expect(niceStep(10, 4)).toBe(2.5);
  expect(niceStep(7, 5)).toBe(2);
  expect(niceStep(0.9, 5)).toBe(0.2);
  expect(niceStep(43_000, 5)).toBe(10_000);
  expect(niceStep(3, 5)).toBe(1);
  expect(niceStep(0, 5)).toBe(1);
});

test('an axis has round ends on the step, from zero for positive data', () => {
  expect(niceScale(10, 95, 5)).toEqual({
    min: 0,
    max: 100,
    step: 20,
    ticks: [0, 20, 40, 60, 80, 100],
  });
  expect(niceScale(12, 87, 4).ticks).toEqual([0, 25, 50, 75, 100]);
  expect(niceScale(-30, 45, 5)).toEqual({
    min: -40,
    max: 60,
    step: 20,
    ticks: [-40, -20, 0, 20, 40, 60],
  });
  expect(niceScale(-80, -10, 4).ticks).toEqual([-80, -60, -40, -20, 0]);
});

test('without zero the axis keeps close to the data', () => {
  expect(niceScale(1012, 1088, 4, false).ticks).toEqual([1000, 1020, 1040, 1060, 1080, 1100]);
  expect(niceScale(5, 5, 5, false)).toMatchObject({ min: 2, max: 8 });
});

test('ticks have no binary noise', () => {
  expect(niceScale(0, 0.3, 3).ticks).toEqual([0, 0.1, 0.2, 0.3]);
  expect(niceScale(0.1, 0.7, 7).ticks).toEqual([0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7]);
  expect(niceScale(-0.25, 0, 5).ticks).toEqual([-0.25, -0.2, -0.15, -0.1, -0.05, 0]);
});

test('empty and flat data still give an axis', () => {
  expect(niceScale(0, 0, 5)).toEqual({
    min: 0,
    max: 1,
    step: 0.2,
    ticks: [0, 0.2, 0.4, 0.6, 0.8, 1],
  });
  expect(niceScale(7, 7, 5).ticks).toEqual([0, 2, 4, 6, 8]);
  expect(niceScale(Number.NaN, Infinity, 2).ticks).toEqual([0, 0.5, 1]);
});

test('scales map linearly, the y axis upside down', () => {
  const y = linear([0, 100], [300, 20]);
  expect(y(0)).toBe(300);
  expect(y(100)).toBe(20);
  expect(y(50)).toBe(160);
  expect(linear([5, 5], [0, 10])(5)).toBe(0);
});

test('tick counts follow the axis length; lines start at zero when near it', () => {
  expect(tickCount(40)).toBe(2);
  expect(tickCount(260)).toBe(5);
  expect(tickCount(2000)).toBe(10);
  expect(lineStartsAtZero(3, 10)).toBe(true);
  expect(lineStartsAtZero(980, 1020)).toBe(false);
  expect(lineStartsAtZero(-5, 5)).toBe(true);
});
