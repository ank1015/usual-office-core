import { expect, test } from 'vitest';

import {
  clipToFrame,
  exportFileName,
  fitScale,
  parseScale,
  pdfPageSize,
  unionBounds,
  uniqueNames,
  unreadMessage,
  zipName,
} from './exportNames.ts';

test('CANVAS-IO-003: a custom scale is read as typed', () => {
  expect(parseScale('1.5')).toBe(1.5);
  expect(parseScale('1.5x')).toBe(1.5);
  expect(parseScale('3×')).toBe(3);
  expect(parseScale('0,5')).toBe(0.5);
  expect(parseScale(' 2X ')).toBe(2);
  expect(parseScale('1.234')).toBe(1.23);
  expect(parseScale('0.05')).toBeNull();
  expect(parseScale('4.5')).toBeNull();
  expect(parseScale('two')).toBeNull();
  expect(parseScale('')).toBeNull();
});

test('CANVAS-IO-003: file names keep letters, digits, _, - and spaces, with the scale', () => {
  expect(exportFileName('Hero', 'png', 2)).toBe('Hero@2x.png');
  expect(exportFileName('Hero', 'png', 0.5)).toBe('Hero@0.5x.png');
  expect(exportFileName('Hero', 'jpg', 1)).toBe('Hero.jpg');
  expect(exportFileName(' Sign-up / Step 1! ', 'svg', 2)).toBe('Sign-up  Step 1.svg');
  expect(exportFileName('★☆', 'html')).toBe('Frame.html');
  expect(exportFileName('Café', 'pdf')).toBe('Café.pdf');
});

test('CANVAS-IO-003: repeated names in a zip are numbered', () => {
  expect(uniqueNames(['A@2x.png', 'A@2x.png', 'B.png', 'A@2x.png'])).toEqual([
    'A@2x.png',
    'A@2x (2).png',
    'B.png',
    'A@2x (3).png',
  ]);
  expect(zipName('Design', 'Page 1')).toBe('Design - Page 1.zip');
});

test('CANVAS-IO-004: a 10,000 px square at 2x exports at 0.8x', () => {
  expect(fitScale({ width: 10_000, height: 10_000 }, 2)).toEqual({ scale: 0.8, lowered: true });
  expect(fitScale({ width: 640, height: 480 }, 2)).toEqual({ scale: 2, lowered: false });
  expect(fitScale({ width: 20_000, height: 100 }, 1)).toEqual({ scale: 0.81, lowered: true });
  expect(fitScale({ width: 200_000, height: 200_000 }, 1)).toEqual({ refused: true });
});

test('CANVAS-IO-004: One Image spans the frames as they lie', () => {
  expect(
    unionBounds([
      { x: 0, y: 0, width: 100, height: 100 },
      { x: 1000, y: 500, width: 100, height: 100 },
    ]),
  ).toEqual({ x: 0, y: 0, width: 1100, height: 600 });
  const turned = unionBounds([{ x: 0, y: 0, width: 100, height: 100, rotation: 45 }]);
  expect(turned.width).toBeCloseTo(141.42, 1);
});

test('CANVAS-IO-008: an element is cut to its frame, rounded outward', () => {
  expect(
    clipToFrame({ x: 10.5, y: -4, width: 20, height: 30.2 }, { width: 100, height: 100 }),
  ).toEqual({ x: 10, y: 0, width: 21, height: 27 });
  expect(
    clipToFrame({ x: 120, y: 0, width: 20, height: 20 }, { width: 100, height: 100 }),
  ).toBeNull();
});

test('CANVAS-IO-006: a PDF page fits 19,200 px', () => {
  expect(pdfPageSize({ width: 30_000, height: 1000 })).toEqual({
    scale: 0.64,
    width: 19_200,
    height: 640,
  });
  expect(pdfPageSize({ width: 400, height: 300 })).toEqual({ scale: 1, width: 400, height: 300 });
  expect(pdfPageSize({ width: 300_000, height: 10 })).toBeNull();
});

test('CANVAS-IO-009: the message counts what could not be read', () => {
  expect(unreadMessage({ pictures: 2, stylesheets: 0, fonts: 0 })).toBe(
    "Exported. 2 pictures from other sites couldn't be included.",
  );
  expect(unreadMessage({ pictures: 1, stylesheets: 1, fonts: 3 })).toBe(
    "Exported. 1 picture, 1 stylesheet and 3 fonts from other sites couldn't be included.",
  );
  expect(unreadMessage({ pictures: 0, stylesheets: 0, fonts: 0 })).toBeUndefined();
});
