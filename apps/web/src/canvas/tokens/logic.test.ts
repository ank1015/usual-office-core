/* oxlint-disable unicorn/consistent-function-scoping -- test helpers sit by their tests */
import { describe, expect, it } from 'vitest';

import { Canvas, type Context, type Token } from '../../../../../packages/core/src/canvas.ts';
import {
  boundName,
  boundShorthand,
  createAndBind,
  fieldTokens,
  nextThemeName,
  pickThemeOps,
  propertyKind,
  shownTheme,
  themeValue,
  tokensByKind,
  unlinkedValue,
} from './logic.ts';

const ana = { id: 'u1', kind: 'person', name: 'Ana' } as const;
const at = (time: number): Context => ({ author: ana, at: time });

function tab() {
  const c = Canvas.create();
  c.apply(
    [
      { type: 'addFrame', id: 'f1', page: 'p1', html: '<p style="color:red">a</p>' },
      { type: 'addFrame', id: 'f2', page: 'p1', x: 1000, html: '<p>b</p>' },
      { type: 'addFrame', id: 'f3', page: 'p1', x: 2000, html: '<p>c</p>' },
      { type: 'createTheme', id: 'th-dark', name: 'dark' },
      { type: 'createToken', id: 't1', name: 'ink', kind: 'color', value: '#111111' },
      {
        type: 'createToken',
        id: 't2',
        name: 'surface',
        kind: 'color',
        value: '#ffffff',
        themes: { 'th-dark': 'var(--ink)' },
      },
      { type: 'createToken', id: 't3', name: 'radius-1', kind: 'radius', value: '8px' },
    ],
    at(1),
  );
  return c;
}

describe('the Tokens tab', () => {
  it('groups tokens by kind in the spec order', () => {
    using c = tab();
    expect(tokensByKind(c).map((g) => [g.info.kind, g.tokens.map((t) => t.name)])).toEqual([
      ['color', ['--ink', '--surface']],
      ['radius', ['--radius-1']],
    ]);
  });
  it("greys a theme's value inherited from the default", () => {
    using c = tab();
    const [ink, surface] = c.tokens() as [Token, Token];
    expect(themeValue(ink, 'th-dark')).toEqual({ value: '#111111', inherited: true });
    expect(themeValue(surface, 'th-dark')).toEqual({ value: 'var(--ink)', inherited: false });
    expect(themeValue(surface, 'default')).toEqual({ value: '#ffffff', inherited: false });
  });
  it('names a new theme theme-N', () => {
    using c = tab();
    expect(nextThemeName(c)).toBe('theme-1');
    c.apply({ type: 'createTheme', id: 'x', name: 'theme-1' }, at(2));
    expect(nextThemeName(c)).toBe('theme-2');
  });
  it('picks dark for two selected frames in one batch', () => {
    using c = tab();
    const applied = c.apply(pickThemeOps(c, 'p1', ['f1', 'f2'], 'th-dark'), at(2));
    expect(c.frameHtml('f1')).toContain('data-uo-theme="dark"');
    expect(c.frameHtml('f2')).toContain('data-uo-theme="dark"');
    expect(c.frameHtml('f3')).not.toContain('data-uo-theme');
    expect(shownTheme(c, ['f1', 'f2'])).toBe('th-dark');
    expect(shownTheme(c, ['f1', 'f3'])).toBeUndefined();
    c.apply(applied.reverse, at(3));
    expect(c.frameHtml('f1')).not.toContain('data-uo-theme');
  });
  it('switches every frame on the page with none selected, and back to default', () => {
    using c = tab();
    c.apply(pickThemeOps(c, 'p1', [], 'th-dark'), at(2));
    expect(shownTheme(c, ['f1', 'f2', 'f3'])).toBe('th-dark');
    c.apply(pickThemeOps(c, 'p1', [], 'default'), at(3));
    expect(shownTheme(c, ['f1', 'f2', 'f3'])).toBe('default');
  });
});

describe('binding a field', () => {
  it('maps properties to kinds', () => {
    expect(propertyKind('background-color')).toBe('color');
    expect(propertyKind('border-top-color')).toBe('color');
    expect(propertyKind('border-top-left-radius')).toBe('radius');
    expect(propertyKind('padding-inline-start')).toBe('spacing');
    expect(propertyKind('gap')).toBe('spacing');
    expect(propertyKind('font-weight')).toBe('fontWeight');
    expect(propertyKind('display')).toBeUndefined();
  });
  it('reads bound values and shorthands', () => {
    expect(boundName(' var(--color-1) ')).toBe('--color-1');
    expect(boundName('var(--color-1, red)')).toBe('--color-1');
    expect(boundName('color-mix(in srgb, var(--a) 50%, white)')).toBeUndefined();
    expect(boundShorthand(['var(--r)', 'var(--r)', 'var(--r)', 'var(--r)'])).toBe('--r');
    expect(boundShorthand(['var(--r)', '4px'])).toBeUndefined();
  });
  it("lists a kind's tokens resolved under the frame's theme", () => {
    using c = tab();
    expect(fieldTokens(c, 'color', 'th-dark').map((t) => t.value)).toEqual(['#111111', '#111111']);
    expect(fieldTokens(c, 'color', null).map((t) => t.value)).toEqual(['#111111', '#ffffff']);
    expect(unlinkedValue(c, '--surface', 'th-dark')).toBe('#111111');
  });
  it('creates a token from a fill and binds it in one batch', () => {
    using c = tab();
    const element = c.select('f1', 'p').elements[0] ?? '';
    const name = c.nextTokenName('color');
    const ops = createAndBind('t9', name, 'color', 'red', (bound) => [
      { type: 'setStyle', frame: 'f1', element, styles: { color: bound } },
    ]);
    const applied = c.apply(ops, at(2));
    expect(c.frameHtml('f1')).toContain('color: var(--color-1)');
    expect(c.tokens().some((t) => t.name === '--color-1' && t.value === 'red')).toBe(true);
    c.apply(applied.reverse, at(3));
    expect(c.tokens().some((t) => t.name === '--color-1')).toBe(false);
    expect(c.frameHtml('f1')).not.toContain('var(');
  });
});
