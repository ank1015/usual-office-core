// CANVAS-IO-018: the story index, and paths and modules inside the build's frame.
import { describe, expect, test } from 'vitest';

import { variantValues } from './capture.ts';
import { BASE, resolvePath, rewriteModule } from './frame.ts';
import { NOT_STORYBOOK, baseStory, components, parseIndex } from './stories.ts';
import { tokenKind } from './write.ts';

const story = (name: string) => ({ id: name.toLowerCase(), name, title: 'T' });

describe('CANVAS-IO-018 story index', () => {
  test('index.json v5 lists stories, not docs, grouped by title', () => {
    const stories = parseIndex(
      JSON.stringify({
        v: 5,
        entries: {
          'a-button--docs': { id: 'a-button--docs', title: 'A/Button', name: 'Docs', type: 'docs' },
          'a-button--secondary': {
            id: 'a-button--secondary',
            title: 'A/Button',
            name: 'Secondary',
            type: 'story',
          },
          'a-button--primary': {
            id: 'a-button--primary',
            title: 'A/Button',
            name: 'Primary',
            type: 'story',
          },
          'a-card--first': { id: 'a-card--first', title: 'A/Card', name: 'First', type: 'story' },
        },
      }),
    );
    expect(stories.map((s) => s.id)).toEqual([
      'a-button--secondary',
      'a-button--primary',
      'a-card--first',
    ]);
    const made = components(stories);
    expect(made.map((c) => [c.name, c.base])).toEqual([
      ['Button', 'a-button--primary'],
      ['Card', 'a-card--first'],
    ]);
  });

  test('stories.json v3 reads kind and skips docsOnly', () => {
    const stories = parseIndex(
      JSON.stringify({
        v: 3,
        stories: {
          'x--default': { id: 'x--default', kind: 'X', name: 'Default' },
          'x--docs': { id: 'x--docs', kind: 'X', name: 'Docs', parameters: { docsOnly: true } },
        },
      }),
    );
    expect(stories).toEqual([{ id: 'x--default', name: 'Default', title: 'X' }]);
  });

  test('the base story is Default, Primary, Basic or Playground, else the first', () => {
    expect(baseStory([story('Large'), story('Playground'), story('Basic')])).toBe('basic');
    expect(baseStory([story('Large'), story('Small')])).toBe('large');
  });

  test('clashing last parts take more of the path', () => {
    const made = components([
      { id: 'a', name: 'Default', title: 'Forms/Button' },
      { id: 'b', name: 'Default', title: 'Nav/Button' },
    ]);
    expect(made.map((c) => c.name)).toEqual(['Forms Button', 'Nav Button']);
  });

  test('a file that is not an index is refused', () => {
    expect(() => parseIndex('nope')).toThrow(NOT_STORYBOOK);
    expect(() => parseIndex('{"v":5}')).toThrow(NOT_STORYBOOK);
  });
});

describe('CANVAS-IO-018 frame', () => {
  test('paths resolve from the file, inside the folder', () => {
    expect(resolvePath('sb-preview/runtime.js', '../assets/a.js')).toBe('assets/a.js');
    expect(resolvePath('iframe.html', './x/y.css?v=1')).toBe('x/y.css');
    expect(resolvePath('a/b.js', '/c.js')).toBe('c.js');
    expect(resolvePath('a/b.js', `${BASE}d/e.js`)).toBe('d/e.js');
    expect(resolvePath('a/b.js', 'https://example.com/x.js')).toBeUndefined();
  });

  test('modules import on the base, and import.meta.url is the file on it', () => {
    const text = rewriteModule(
      'import a from "./a.js";\nexport * from \'../b.js\';\nimport("./c.js");\nnew URL("x", import.meta.url);\nimport "react";',
      'assets/m.js',
    );
    expect(text).toContain(`from "${BASE}assets/a.js"`);
    expect(text).toContain(`from '${BASE}b.js'`);
    expect(text).toContain(`import("${BASE}assets/c.js")`);
    expect(text).toContain(`new URL("x", "${BASE}assets/m.js")`);
    expect(text).toContain('import "react"');
  });
});

describe('CANVAS-IO-018 props and tokens', () => {
  test('options of 2 to 12 values and booleans are variants', () => {
    expect(variantValues({ options: ['a', 'b', 'c'] })).toEqual(['a', 'b', 'c']);
    expect(variantValues({ type: { name: 'boolean' } })).toEqual(['false', 'true']);
    expect(variantValues({ options: ['only'] })).toBeUndefined();
    expect(
      variantValues({ options: Array.from({ length: 13 }, (_, i) => `v${i}`) }),
    ).toBeUndefined();
  });

  test('radius and font-family custom properties are their kinds', () => {
    expect(tokenKind('--radius-md', '6px')).toBe('radius');
    expect(tokenKind('--font-body', '"Inter", sans-serif')).toBe('fontFamily');
    expect(tokenKind('--space-2', '8px')).toBeUndefined();
  });
});
