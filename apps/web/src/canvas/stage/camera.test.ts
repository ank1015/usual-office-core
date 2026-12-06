import { describe, expect, test } from 'vitest';

import {
  between,
  centre,
  easeInOut,
  enterCamera,
  fit,
  fitBoxOf,
  MAX_ZOOM,
  MIN_ZOOM,
  parseZoom,
  pinchCamera,
  toDesign,
  toScreen,
  turnedBox,
  unionBox,
  wheelFactor,
  zoomAbout,
  zoomText,
} from './camera.ts';

const area = (width: number, height: number) => ({ x: 0, y: 0, width, height });

describe('[CANVAS-STAGE-003] the camera', () => {
  test('screen and design points convert both ways', () => {
    const camera = { x: 40, y: -20, zoom: 2.5 };
    expect(toScreen(camera, { x: 10, y: 8 })).toEqual({ x: 65, y: 0 });
    expect(toDesign(camera, { x: 65, y: 0 })).toEqual({ x: 10, y: 8 });
  });

  test('zooming about a point keeps the design point under it', () => {
    const camera = zoomAbout({ x: 10, y: 20, zoom: 1 }, 2, { x: 110, y: 120 });
    expect(camera).toEqual({ x: -90, y: -80, zoom: 2 });
    expect(toDesign(camera, { x: 110, y: 120 })).toEqual({ x: 100, y: 100 });
  });

  test('the zoom stays between 8% and 1600%', () => {
    expect(zoomAbout({ x: 0, y: 0, zoom: 1 }, 100, { x: 0, y: 0 }).zoom).toBe(MAX_ZOOM);
    expect(zoomAbout({ x: 0, y: 0, zoom: 1 }, 0.001, { x: 0, y: 0 }).zoom).toBe(MIN_ZOOM);
  });

  test('the typed zoom takes "150", "150%" and "33.3 %"; nothing else', () => {
    expect(parseZoom('150')).toBe(1.5);
    expect(parseZoom('150%')).toBe(1.5);
    expect(parseZoom(' 33.3 % ')).toBeCloseTo(0.333);
    expect(parseZoom('5000')).toBe(MAX_ZOOM);
    expect(parseZoom('1')).toBe(MIN_ZOOM);
    expect(parseZoom('abc')).toBeUndefined();
    expect(parseZoom('0')).toBeUndefined();
    expect(parseZoom('-20')).toBeUndefined();
    expect(zoomText(1.234)).toBe('123%');
  });
});

describe('[CANVAS-STAGE-005] the wheel', () => {
  test('each event zooms by at most a delta of 40', () => {
    expect(wheelFactor(100)).toBe(wheelFactor(40));
    expect(wheelFactor(40)).toBeCloseTo(Math.exp(-0.4));
    expect(wheelFactor(-10)).toBeCloseTo(Math.exp(0.1));
  });
});

describe('[CANVAS-STAGE-005] two fingers', () => {
  test('spreading doubles the zoom about the midpoint; moving together pans', () => {
    const camera = { x: 0, y: 0, zoom: 1 };
    const pinched = pinchCamera(
      camera,
      [
        { x: 90, y: 100 },
        { x: 110, y: 100 },
      ],
      [
        { x: 80, y: 100 },
        { x: 120, y: 100 },
      ],
    );
    expect(pinched.zoom).toBe(2);
    expect(toScreen(pinched, { x: 100, y: 100 })).toEqual({ x: 100, y: 100 });
    const panned = pinchCamera(
      camera,
      [
        { x: 0, y: 0 },
        { x: 10, y: 0 },
      ],
      [
        { x: 30, y: 40 },
        { x: 40, y: 40 },
      ],
    );
    expect(panned).toEqual({ x: 30, y: 40, zoom: 1 });
  });
});

describe('[CANVAS-STAGE-004] fitting', () => {
  test('frames spanning 3,000 × 1,000 fit a 1,000 × 1,000 area at (1000 − 160) / 3000', () => {
    const camera = fit({ x: 0, y: 0, width: 3000, height: 1000 }, area(1000, 1000), 1.25);
    expect(camera.zoom).toBeCloseTo(840 / 3000);
    expect(camera.x).toBeCloseTo(80);
    expect(camera.y).toBeCloseTo((1000 - 1000 * camera.zoom) / 2);
  });

  test('one 100 × 100 frame: 1.25 with Zoom to Fit, (800 − 160) / 130 with Zoom to Selection', () => {
    const box = fitBoxOf({ x: 0, y: 0, width: 100, height: 100 });
    expect(box).toEqual({ x: 0, y: -30, width: 100, height: 130 });
    expect(fit(box, area(1000, 800), 1.25).zoom).toBe(1.25);
    expect(fit(box, area(1000, 800), 16).zoom).toBeCloseTo(640 / 130);
  });

  test('a fit is centred in the area', () => {
    const camera = fit(
      { x: 0, y: 0, width: 100, height: 50 },
      { x: 20, y: 0, width: 1000, height: 600 },
      1,
    );
    expect(camera).toEqual({ zoom: 1, x: 470, y: 275 });
  });

  test('an empty page shows the origin 80 px from the top-left at zoom 1', () => {
    expect(enterCamera(undefined, { x: 20, y: 0, width: 800, height: 600 })).toEqual({
      zoom: 1,
      x: 100,
      y: 80,
    });
  });

  test('entering a page fits its frames at most at zoom 1', () => {
    expect(enterCamera({ x: 0, y: 0, width: 100, height: 100 }, area(1000, 800)).zoom).toBe(1);
  });

  test('a column of ten 400 × 900 frames enters showing its top at its width', () => {
    const column = { x: 0, y: -30, width: 400, height: 10 * 900 + 9 * 40 + 30 };
    const camera = enterCamera(column, area(1000, 800));
    expect(camera.zoom).toBe(1);
    expect(camera.x).toBe(300);
    // The column's top (its label strip) is 80 px from the stage's top.
    expect(toScreen(camera, { x: 0, y: -30 }).y).toBe(80);
  });

  test('a turned frame fits by its turned box', () => {
    const box = turnedBox({ x: 0, y: 0, width: 100, height: 100 }, 45);
    expect(box.width).toBeCloseTo(100 * Math.SQRT2);
    expect(box.x + box.width / 2).toBeCloseTo(50);
    expect(unionBox([])).toBeUndefined();
    expect(
      unionBox([
        { x: 0, y: 0, width: 10, height: 10 },
        { x: 20, y: -5, width: 5, height: 5 },
      ]),
    ).toEqual({ x: 0, y: -5, width: 25, height: 15 });
  });

  test('centring keeps the zoom', () => {
    expect(
      centre({ x: 0, y: 0, zoom: 2 }, { x: 0, y: 0, width: 100, height: 100 }, area(1000, 800)),
    ).toEqual({ zoom: 2, x: 400, y: 300 });
  });

  test('fly-to eases in and out between the cameras', () => {
    expect(easeInOut(0)).toBe(0);
    expect(easeInOut(0.5)).toBe(0.5);
    expect(easeInOut(1)).toBe(1);
    const a = { x: 10, y: 20, zoom: 1 },
      b = { x: -400, y: -200, zoom: 4 };
    expect(between(a, b, 0)).toEqual(a);
    const end = between(a, b, 1);
    expect(end.zoom).toBeCloseTo(4);
    expect(end.x).toBeCloseTo(-400);
    expect(end.y).toBeCloseTo(-200);
    expect(between(a, b, 0.5).zoom).toBeCloseTo(2);
  });
});
