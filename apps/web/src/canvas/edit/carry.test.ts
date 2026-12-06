import { describe, expect, it } from 'vitest';
import {
  carryCss,
  mergeCarried,
  parseCss,
  idRules,
  predictRenames,
  renameIds,
  scoped,
  splitSelectors,
  stylesOf,
} from './carry.ts';

function matches(s: string): boolean {
  return s === '.btn' || s === '.btn*';
}

describe('CANVAS-EDIT-039 carried CSS', () => {
  const sheet = `
    :root { --brand: #7719aa; }
    .btn { color: var(--brand); animation: pop 1s; }
    .btn:hover { color: red; }
    .other { color: blue; }
    @media (min-width: 600px) { .btn::before { content: "→"; } .other { margin: 0; } }
    @keyframes pop { from { opacity: 0 } to { opacity: 1 } }
    @keyframes unused { from { opacity: 0 } }
  `;

  it('keeps the rules that reach the copy, states included, scoped and grouped', () => {
    const css = carryCss([sheet], matches, 'abcd1234');
    const s = '[data-uo-carried-scope="abcd1234"]';
    expect(css).toContain(`:is(${s}, ${s} *):is(.btn) { color: var(--brand); animation: pop 1s; }`);
    expect(css).toContain(`:is(${s}, ${s} *):is(.btn:hover) { color: red; }`);
    expect(css).toContain(`@media (min-width: 600px) {\n:is(${s}, ${s} *):is(.btn)::before`);
    expect(css).not.toContain('.other');
    expect(css).toContain('@keyframes pop');
    expect(css).not.toContain('unused');
    expect(css).toContain(`${s} { --brand: #7719aa; }`);
  });

  it('carries nothing when no rule reaches the copy', () => {
    expect(carryCss([sheet], () => false, 'x')).toBe('');
  });

  it('splits selector lists and parses groups', () => {
    expect(splitSelectors('a, :is(b, c), d[x=","]')).toEqual(['a', ':is(b, c)', 'd[x=","]']);
    expect(parseCss('@media print { a { b: c } }')[0]).toMatchObject({ kind: 'group' });
    expect(scoped('.a::after', 's')).toBe(
      ':is([data-uo-carried-scope="s"], [data-uo-carried-scope="s"] *):is(.a)::after',
    );
  });

  it('merges without repeating rules, and finds a document’s sheets', () => {
    const merged = mergeCarried('.a { b: c }', '.a { b: c }\n.d { e: f }');
    expect(merged).toBe('.a { b: c }\n.d { e: f }');
    const found = stylesOf('<style>.x{}</style><style data-uo-carried>.y{}</style>');
    expect(found.carried).toBe('.y{}');
    expect(found.sheets).toEqual(['.x{}', '.y{}']);
  });

  it('renames clashing keyframes and fonts, and follows id renames', () => {
    const frame =
      '@keyframes pop { from { opacity: 1 } } @font-face { font-family: "Brand"; src: url(a.woff2) }';
    const added =
      '@keyframes pop { from { opacity: 0 } }\n@font-face { font-family: "Brand"; src: url(b.woff2) }\n.b { animation: pop 1s; font-family: "Brand", serif }';
    const merged = mergeCarried(null, added, [frame]) ?? '';
    expect(merged).toContain('@keyframes pop-2');
    expect(merged).toContain('animation: pop-2 1s');
    expect(merged).toContain('font-family: "Brand-2", serif');
    expect(merged).toContain('font-family: "Brand-2"; src: url(b.woff2)');
    const same = mergeCarried(null, '@keyframes pop { from { opacity: 1 } }', [frame]);
    expect(same).toBe('@keyframes pop { from { opacity: 1 } }');

    const ids = predictRenames(new Set(['hero', 'hero-copy']), ['hero', 'grad', 'x'], 'clashes');
    expect([...ids]).toEqual([['hero', 'hero-copy-2']]);
    expect(predictRenames(new Set(), ['a'], 'all').get('a')).toBe('a-copy');
    const css = renameIds(
      'div#hero > .t { fill: url(#hero); color: #hero1 }',
      new Map([['hero', 'h2']]),
    );
    expect(css).toBe('div#h2 > .t { fill: url(#h2); color: #hero1 }');
    const dup = idRules(
      ['#hero, .a { color: red } .b { x: y } @media print { #hero { y: z } }'],
      new Map([['hero', 'hero-copy']]),
    );
    expect(dup).toBe('#hero-copy { color: red }\n@media print {\n#hero-copy { y: z }\n}');
  });
});
