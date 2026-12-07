import { describe, expect, test } from 'vitest';

import { fillStyles, paintRoot, tokenedShorthand } from './frameFill.ts';

const root = (backgroundColor: string, width = 400, height = 300) => ({
  backgroundColor,
  backgroundImage: 'none',
  rect: { x: 0, y: 0, width, height },
});
const viewport = { width: 400, height: 300 };
const clear = 'rgba(0, 0, 0, 0)';

describe('[CANVAS-EDIT-017] the frame fill', () => {
  test('body paints the frame, unless html alone is painted or body is under half the viewport', () => {
    expect(paintRoot(root(clear), root(clear), viewport)).toBe('body');
    expect(paintRoot(root('rgb(255, 0, 0)'), root(clear), viewport)).toBe('html');
    expect(paintRoot(root('rgb(255, 0, 0)'), root('rgb(0, 0, 255)'), viewport)).toBe('body');
    expect(paintRoot(root('rgb(255, 0, 0)'), root('rgb(0, 0, 255)', 400, 100), viewport)).toBe(
      'html',
    );
    // With html unpainted, an empty body's background still fills the viewport.
    expect(paintRoot(root(clear), root('rgb(0, 0, 255)', 400, 0), viewport)).toBe('body');
  });

  test('a colour replaces a tokened shorthand and a gradient; none clears both', () => {
    const plain = { backgroundColor: clear, backgroundImage: 'none', tokened: false };
    expect(fillStyles('#ff0000', plain)).toEqual({ 'background-color': '#ff0000' });
    expect(
      fillStyles('#ff0000', {
        ...plain,
        backgroundImage: 'linear-gradient(red, blue)',
        tokened: true,
      }),
    ).toEqual({ background: null, 'background-color': '#ff0000', 'background-image': 'none' });
    expect(fillStyles(null, plain)).toEqual({
      'background-color': 'transparent',
      'background-image': 'none',
    });
  });

  test('a token in the background shorthand is found in the start tag', () => {
    expect(tokenedShorthand('<body style="margin: 0; background: var(--bg);">')).toBe(true);
    expect(tokenedShorthand('<body style="background-color: var(--bg)">')).toBe(false);
    expect(tokenedShorthand('<body style="background: #fff">')).toBe(false);
    expect(tokenedShorthand('<body>')).toBe(false);
  });
});
