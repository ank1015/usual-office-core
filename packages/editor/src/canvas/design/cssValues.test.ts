import { describe, expect, it } from 'vitest';
import {
  alignmentCell,
  alignmentStyles,
  blurOf,
  flexAxes,
  lengthValue,
  NEW_SHADOW,
  parseColor,
  parseShadows,
  ratioOf,
  ratioOff,
  ratioOn,
  ratioSize,
  sizeMode,
  sizeStyles,
  spacingForm,
  spacingStyles,
  withAlpha,
  withBlur,
  writeColor,
  writeShadows,
} from './cssValues.ts';

describe('CANVAS-EDIT-013 size', () => {
  it('reads modes from the specified value', () => {
    expect(sizeMode('')).toBe('auto');
    expect(sizeMode('auto')).toBe('auto');
    expect(sizeMode('max-content')).toBe('hug');
    expect(sizeMode('100%')).toBe('fill');
    expect(sizeMode('calc(100% - 24px)')).toBe('fill');
    expect(sizeMode('120px')).toBe('fixed');
    expect(sizeMode('120px', true, 1)).toBe('fill');
  });

  it('writes fill on the flex main axis as a grow', () => {
    expect(sizeStyles('width', 'fill', { flexMain: true })).toEqual({
      width: 'auto',
      'flex-grow': '1',
      'flex-shrink': '1',
      'flex-basis': '0px',
      'min-width': '0px',
    });
    expect(sizeStyles('width', 'fill', { edges: 24, contentBox: true })).toEqual({
      width: 'calc(100% - 24px)',
    });
    expect(sizeStyles('height', 'fixed', { px: 40.456, flexMain: true })).toEqual({
      height: '40.46px',
      'flex-grow': '0',
      'flex-shrink': '0',
      'flex-basis': 'auto',
    });
    expect(sizeStyles('width', 'hug')).toEqual({ width: 'fit-content' });
  });

  it('keeps the ratio: 200 × 100, width typed 300', () => {
    expect(ratioOn(200, 100, { width: 'fixed', height: 'fixed' })).toEqual({
      'aspect-ratio': '200 / 100',
      height: 'auto',
    });
    expect(ratioSize('width', 300, 2, 'auto')).toEqual({ width: '300px', height: 'auto' });
    expect(ratioSize('width', 300, 2, 'fixed')).toEqual({ width: '300px', height: '150px' });
    expect(ratioOff({ width: 200, height: 100 }, { width: 'fixed', height: 'auto' })).toEqual({
      'aspect-ratio': 'auto',
      height: '100px',
    });
    expect(ratioOf('200 / 100')).toBe(2);
    expect(ratioOf('auto 4 / 3', 1.5)).toBe(1.5);
  });

  it('reads typed lengths', () => {
    expect(lengthValue('8')).toBe('8px');
    expect(lengthValue('1.5em')).toBe('1.5em');
    expect(lengthValue('')).toBeNull();
    expect(lengthValue('-4')).toBe('0px');
    expect(lengthValue('-4', { negative: true })).toBe('-4px');
    expect(lengthValue('auto')).toBeUndefined();
    expect(lengthValue('auto', { auto: true })).toBe('auto');
    expect(lengthValue('var(--space-2)')).toBe('var(--space-2)');
    expect(lengthValue('wide')).toBeUndefined();
  });
});

describe('CANVAS-EDIT-014 auto layout alignment', () => {
  it('maps the top-left cell of a row-reverse box', () => {
    const axes = flexAxes('row-reverse');
    expect(alignmentStyles(0, 0, axes)).toEqual({
      'justify-content': 'flex-end',
      'align-items': 'flex-start',
    });
    expect(alignmentCell('flex-end', 'flex-start', axes)).toEqual([0, 0]);
  });

  it('maps a column, and leaves a space distribution alone', () => {
    const axes = flexAxes('column');
    expect(alignmentStyles(2, 1, axes)).toEqual({
      'justify-content': 'center',
      'align-items': 'flex-end',
    });
    expect(alignmentStyles(2, 1, axes, 'space-between')).toEqual({ 'align-items': 'flex-end' });
  });
});

describe('CANVAS-EDIT-015 spacing', () => {
  it('reads back the shortest form and writes pairs as longhands', () => {
    expect(spacingForm([4, 4, 4, 4])).toEqual([4]);
    expect(spacingForm([4, 8, 4, 8])).toEqual([4, 8]);
    expect(spacingForm([1, 2, 3, 4])).toEqual([1, 2, 3, 4]);
    expect(spacingStyles('padding', 'horizontal', '8px')).toEqual({
      'padding-left': '8px',
      'padding-right': '8px',
    });
  });
});

describe('CANVAS-EDIT-017 colours', () => {
  it('writes hex, or rgba with alpha, and keeps other spaces', () => {
    expect(parseColor('rgb(255, 0, 0)')).toEqual({ r: 255, g: 0, b: 0, a: 1 });
    expect(writeColor({ r: 255, g: 0, b: 0, a: 1 })).toBe('#ff0000');
    expect(writeColor({ r: 255, g: 0, b: 0, a: 0.5 })).toBe('rgba(255, 0, 0, 0.5)');
    expect(withAlpha('oklch(70% 0.1 200)', 0.5)).toBe('rgb(from oklch(70% 0.1 200) r g b / 0.5)');
  });
});

describe('CANVAS-EDIT-018 effects', () => {
  it('adds a drop shadow then an inner shadow', () => {
    const one = writeShadows([NEW_SHADOW]) ?? '';
    // As the browser reads it back.
    const computed = 'rgba(0, 0, 0, 0.25) 0px 4px 4px 0px';
    expect(one).toBe('0px 4px 4px 0px #00000040');
    expect(writeShadows([...parseShadows(computed), { ...NEW_SHADOW, inset: true }])).toBe(
      '0px 4px 4px 0px #00000040, inset 0px 4px 4px 0px #00000040',
    );
  });

  it('puts a layer blur beside the other filters', () => {
    expect(withBlur('saturate(2)', 4)).toBe('saturate(2) blur(4px)');
    expect(withBlur('saturate(2) blur(4px)', null)).toBe('saturate(2)');
    expect(withBlur('none', 2)).toBe('blur(2px)');
    expect(blurOf('saturate(2) blur(4px)')).toBe(4);
  });
});
