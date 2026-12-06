import { describe, expect, it } from 'vitest';

import { clipboardToken, firstSource, rewriteTargets } from './frameClipboard.ts';

const one = '<!doctype html><html><body>1</body></html>';
const two = '<!doctype html><html><body>2</body></html>';
const marked = `<meta name="uo-clipboard" content="frames c123">${one}${two}`;

describe('clipboardToken', () => {
  it('reads the token of copied frames', () => {
    expect(clipboardToken(marked)).toBe('c123');
  });
  it('allows the wrapping browsers add', () => {
    expect(clipboardToken(`<meta charset='utf-8'><html><body><!--StartFragment-->${marked}`)).toBe(
      'c123',
    );
  });
  it('ignores a marker after other content', () => {
    expect(clipboardToken(`<p>x</p>${marked}`)).toBeUndefined();
    expect(clipboardToken(one)).toBeUndefined();
  });
});

describe('firstSource', () => {
  it('gives the first copied source', () => {
    expect(firstSource(marked)).toBe(one);
  });
});

describe('rewriteTargets', () => {
  const ids = new Map([
    ['a', 'x1'],
    ['b', 'x2'],
  ]);
  it('moves targets in the attribute form', () => {
    expect(rewriteTargets('<a data-uo-action="navigate:a">', ids)).toBe(
      '<a data-uo-action="navigate:x1">',
    );
    expect(rewriteTargets('<a data-uo-action="swap-overlay:b">', ids)).toBe(
      '<a data-uo-action="swap-overlay:x2">',
    );
  });
  it('moves targets in the JSON form and keeps targets outside the copy', () => {
    const html = `<a data-uo-interactions='[{"on":"click","action":"overlay:b"},{"on":"click","action":"navigate:c"}]'>`;
    expect(rewriteTargets(html, ids)).toBe(
      `<a data-uo-interactions='[{"on":"click","action":"overlay:x2"},{"on":"click","action":"navigate:c"}]'>`,
    );
    expect(
      rewriteTargets(
        '<a data-uo-interactions="[{&quot;action&quot;:&quot;navigate:a&quot;}]">',
        ids,
      ),
    ).toBe('<a data-uo-interactions="[{&quot;action&quot;:&quot;navigate:x1&quot;}]">');
  });
  it('leaves text that is not an interaction', () => {
    expect(rewriteTargets('<p>navigate:a</p>', ids)).toBe('<p>navigate:a</p>');
  });
});
