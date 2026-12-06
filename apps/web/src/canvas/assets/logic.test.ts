/* oxlint-disable unicorn/consistent-function-scoping -- test helpers sit by their tests */
import { describe, expect, it } from 'vitest';

import { Canvas, type Context } from '../../../../../packages/core/src/canvas.ts';
import {
  adoptAndPlaceOps,
  clickTarget,
  componentName,
  elementStem,
  lockedTarget,
  matching,
  placeOps,
  propStem,
} from './logic.ts';

const ana = { id: 'u1', kind: 'person', name: 'Ana' } as const;
const at = (time: number): Context => ({ author: ana, at: time });

function withCard() {
  const c = Canvas.create();
  c.apply(
    [
      {
        type: 'addFrame',
        id: 'f1',
        page: 'p1',
        html: '<div class="price-card"><h3>Pro</h3></div><p class="after">x</p>',
      },
      { type: 'addFrame', id: 'f2', page: 'p1', x: 2000, html: '<p>empty</p>' },
    ],
    at(1),
  );
  const card = c.select('f1', '.price-card').elements[0] ?? '';
  c.apply(
    { type: 'createComponent', id: 'c1', name: 'Price Card', from: { frame: 'f1', element: card } },
    at(2),
  );
  return { c, card };
}

describe('placing a card', () => {
  const view = { page: 'p1', selection: [] as string[], picked: null };
  it('goes after the picked element, else last in the selected frame, else in a new frame', () => {
    expect(
      clickTarget({ ...view, picked: { frame: 'f1', elements: ['e2'] } }, { x: 0, y: 0 }),
    ).toEqual({ kind: 'after', frame: 'f1', element: 'e2' });
    expect(clickTarget({ ...view, selection: ['f2'] }, { x: 0, y: 0 })).toEqual({
      kind: 'frame',
      frame: 'f2',
    });
    expect(clickTarget(view, { x: 1000, y: 500 })).toEqual({
      kind: 'new',
      page: 'p1',
      at: { x: 640, y: 260 },
    });
  });
  it('inserts an instance right after the selected element', () => {
    const { c, card } = withCard();
    using canvas = c;
    canvas.apply(
      placeOps('c1', 'Price Card', { kind: 'after', frame: 'f1', element: card }, 'nf'),
      at(3),
    );
    const html = canvas.frameHtml('f1');
    const after = html.indexOf('class="after"');
    const instance = html.indexOf('data-uo-instance');
    expect(instance).toBeGreaterThan(html.indexOf('data-uo-component'));
    expect(instance).toBeLessThan(after);
  });
  it('makes a new frame named after it', () => {
    const { c } = withCard();
    using canvas = c;
    canvas.apply(
      placeOps('c1', 'Price Card', { kind: 'new', page: 'p1', at: { x: 0, y: 900 } }, 'nf'),
      at(3),
    );
    expect(canvas.frame('nf')).toMatchObject({ name: 'Price Card', y: 900 });
    expect(canvas.frameHtml('nf')).toContain('data-uo-instance');
  });
  it('says a locked frame takes nothing', () => {
    const { c } = withCard();
    using canvas = c;
    canvas.apply({ type: 'updateFrame', frame: 'f2', locked: true }, at(3));
    expect(lockedTarget(canvas, { kind: 'frame', frame: 'f2' })).toBe(true);
    expect(lockedTarget(canvas, { kind: 'frame', frame: 'f1' })).toBe(false);
  });
  it('adopts a library card and places it in one batch', () => {
    const ops = adoptAndPlaceOps('lib', 'c9', 'Card', { kind: 'frame', frame: 'f2' }, 'nf');
    expect(ops.map((o) => o.type)).toEqual(['useLibraryComponent', 'insertInstance']);
  });
});

describe('names', () => {
  const el = (tag: string, attrs: Record<string, string> = {}) => ({
    tag,
    attributes: Object.entries(attrs).map(([name, value]) => ({ name, value })),
  });
  it('names a .price-card "Price Card", then "Price Card 2"', () => {
    expect(componentName(elementStem(el('div', { class: 'price-card big' })), [])).toBe(
      'Price Card',
    );
    expect(componentName('price-card', ['Price Card'])).toBe('Price Card 2');
    expect(componentName(elementStem(el('section', { 'data-name': 'hero banner' })), [])).toBe(
      'Hero Banner',
    );
    expect(componentName(elementStem(el('nav')), [])).toBe('Nav');
  });
  it('names a prop from data-name, else the last class, else the tag', () => {
    expect(propStem(el('span', { class: 'card title' }))).toBe('title');
    expect(propStem(el('img'))).toBe('img');
  });
  it('searches by name and description', () => {
    const cards = [
      { name: 'Button', description: 'Primary action' },
      { name: 'Card', description: '' },
    ];
    expect(matching(cards, 'prim').map((c) => c.name)).toEqual(['Button']);
    expect(matching(cards, ' ')).toHaveLength(2);
  });
});
