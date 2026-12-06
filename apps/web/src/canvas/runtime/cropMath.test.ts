import { describe, expect, it } from 'vitest';
import {
  backgroundPicture,
  clampPicture,
  coverPicture,
  cropStyles,
  imgPicture,
  panPicture,
  parseInset,
  parsePosition,
  sliderOf,
  zoomOf,
  zoomOfSlider,
  zoomPicture,
} from './cropMath.ts';

const box = { width: 200, height: 100 };
const natural = { width: 400, height: 400 };

describe('CANVAS-EDIT-034 crop maths', () => {
  it('reads positions and insets as computed', () => {
    expect(parsePosition('50% 50%')).toEqual([{ pct: 50 }, { pct: 50 }]);
    expect(parsePosition('10px 0%')).toEqual([{ px: 10 }, { pct: 0 }]);
    expect(parseInset('inset(10% 20% 30% 40%)')).toEqual([10, 20, 30, 40]);
    expect(parseInset('inset(10%)')).toEqual([10, 10, 10, 10]);
    expect(parseInset('none')).toBeNull();
  });

  it('places an img by object-fit and object-position', () => {
    expect(imgPicture(box, natural, 'cover', parsePosition('50% 50%'), null)).toEqual({
      x: 0,
      y: -50,
      width: 200,
      height: 200,
    });
    expect(imgPicture(box, natural, 'contain', parsePosition('0% 0%'), null)).toEqual({
      x: 0,
      y: 0,
      width: 100,
      height: 100,
    });
    // A view box of the top half, covered: the whole picture is twice as tall as the box shows.
    const half = imgPicture(box, natural, 'cover', parsePosition('50% 50%'), [0, 0, 50, 0]);
    expect(half).toEqual({ x: 0, y: 0, width: 200, height: 200 });
  });

  it('places a background by its size', () => {
    expect(backgroundPicture(box, natural, 'cover', parsePosition('0% 0%'))).toEqual({
      x: 0,
      y: 0,
      width: 200,
      height: 200,
    });
    expect(backgroundPicture(box, natural, '150% auto', parsePosition('100% 0%'))).toEqual({
      x: -100,
      y: 0,
      width: 300,
      height: 300,
    });
  });

  it('keeps the picture covering the box', () => {
    expect(clampPicture({ x: 50, y: 0, width: 200, height: 200 }, box, natural)).toEqual({
      x: 0,
      y: 0,
      width: 200,
      height: 200,
    });
    expect(clampPicture({ x: 0, y: 0, width: 100, height: 100 }, box, natural).width).toBe(200);
  });

  it('snaps the centre within the snap distance, and Option frees it', () => {
    const cover = coverPicture(box, natural);
    expect(panPicture(cover, 0, 4, box, natural, 6).y).toBe(-50);
    expect(panPicture(cover, 0, 4, box, natural, 0).y).toBe(-46);
  });

  it('zooms about a point, 1 to 20 times cover, on a logarithmic slider', () => {
    const cover = coverPicture(box, natural);
    const twice = zoomPicture(cover, 2, box, natural);
    expect(twice.width).toBe(400);
    expect(zoomOf(twice, box, natural)).toBe(2);
    expect(zoomPicture(cover, 50, box, natural).width).toBe(4000);
    expect(sliderOf(1)).toBe(0);
    expect(sliderOf(20)).toBe(1);
    expect(zoomOfSlider(sliderOf(4))).toBeCloseTo(4);
  });

  it('stores a cover crop panned to the left edge as 0% 50%', () => {
    const square = { width: 100, height: 100 };
    const picture = { x: 0, y: 0, width: 200, height: 100 };
    expect(cropStyles('img', square, { width: 200, height: 100 }, picture)).toEqual({
      'object-fit': 'cover',
      'object-position': '0% 50%',
      'object-view-box': 'none',
    });
    expect(cropStyles('background', box, natural, coverPicture(box, natural))).toEqual({
      'background-size': 'cover',
      'background-position': '50% 50%',
      'background-repeat': 'no-repeat',
    });
  });

  it('stores a zoomed crop as a view box, or a background size', () => {
    const picture = { x: -100, y: -150, width: 400, height: 400 };
    expect(cropStyles('img', box, natural, picture)).toEqual({
      'object-fit': 'cover',
      'object-position': '50% 50%',
      'object-view-box': 'inset(37.5% 25% 37.5% 25%)',
    });
    expect(cropStyles('background', box, natural, picture)).toEqual({
      'background-size': '200% auto',
      'background-position': '50% 50%',
      'background-repeat': 'no-repeat',
    });
  });
});
