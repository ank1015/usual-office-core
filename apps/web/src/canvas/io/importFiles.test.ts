import { expect, test } from 'vitest';

import {
  decodeHtml,
  failureMessage,
  fileKind,
  isHtmlText,
  isSvgText,
  layoutRow,
  nameFromFile,
  pictureFrameSize,
  pictureMime,
} from './importFiles.ts';

test('CANVAS-IO-012: files are sorted by kind', () => {
  expect(fileKind({ name: 'a.PNG', type: '' })).toBe('picture');
  expect(fileKind({ name: 'b.svg', type: '' })).toBe('svg');
  expect(fileKind({ name: 'x', type: 'image/svg+xml' })).toBe('svg');
  expect(fileKind({ name: 'c.htm', type: '' })).toBe('html');
  expect(fileKind({ name: 'plan.pdf', type: '' })).toBe('pdf');
  expect(fileKind({ name: 'notes.txt', type: 'text/plain' })).toBe('other');
});

test('CANVAS-IO-012: items land 40 px apart, top-aligned, centred on the point', () => {
  expect(
    layoutRow(
      [
        { width: 100, height: 50 },
        { width: 200, height: 100 },
      ],
      { x: 0, y: 0 },
    ),
  ).toEqual([
    { x: -170, y: -50 },
    { x: -30, y: -50 },
  ]);
});

test('CANVAS-IO-012: one message names each failure and why', () => {
  expect(
    failureMessage([
      { name: 'plan.pdf', why: "PDF isn't supported yet" },
      { name: 'huge.png', why: 'over 20 MB' },
    ]),
  ).toBe(
    "2 files couldn't be imported: plan.pdf (PDF isn't supported yet), huge.png (over 20 MB).",
  );
  expect(failureMessage([])).toBeUndefined();
});

test('CANVAS-IO-013: a picture frame fits 900 px, at least 40 a side', () => {
  expect(pictureFrameSize({ width: 3000, height: 1500 })).toEqual({ width: 900, height: 450 });
  expect(pictureFrameSize({ width: 10, height: 2000 })).toEqual({ width: 40, height: 900 });
  expect(pictureFrameSize({ width: 300, height: 200 })).toEqual({ width: 300, height: 200 });
  expect(pictureFrameSize(null)).toEqual({ width: 512, height: 512 });
  expect(nameFromFile('chart.png', 'Pasted image')).toBe('chart');
  expect(nameFromFile('', 'Dropped image')).toBe('Dropped image');
  expect(nameFromFile('site/index.html', 'Pasted HTML')).toBe('index');
});

test('CANVAS-IO-013: pictures are known by their bytes', () => {
  expect(pictureMime(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 13, 10]))).toBe('image/png');
  expect(pictureMime(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))).toBe('image/jpeg');
  expect(pictureMime(new TextEncoder().encode('hello'))).toBeNull();
});

test('CANVAS-IO-016: HTML is decoded by its BOM, else its meta charset, else UTF-8', () => {
  expect(decodeHtml(new Uint8Array([0xef, 0xbb, 0xbf, 0x41]))).toBe('A');
  const latin = new Uint8Array([
    ...new TextEncoder().encode('<meta charset="iso-8859-1"><p>'),
    0xe9,
  ]);
  expect(decodeHtml(latin)).toBe('<meta charset="iso-8859-1"><p>é');
  expect(decodeHtml(new TextEncoder().encode('<p>é'))).toBe('<p>é');
  expect(isHtmlText('  <!DOCTYPE html><html>')).toBe(true);
  expect(isHtmlText('<HTML lang="en">')).toBe(true);
  expect(isHtmlText('<div>')).toBe(false);
  expect(isSvgText('<?xml version="1.0"?>\n<svg xmlns="http://www.w3.org/2000/svg"/>')).toBe(true);
});
