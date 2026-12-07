/* oxlint-disable unicorn/consistent-function-scoping -- test helpers sit by their tests */
import { describe, expect, it } from 'vitest';

import { Canvas, type Context } from '../../../../../packages/core/src/canvas.ts';
import {
  adoptAndPlaceOps,
  besideLeft,
  bindingName,
  clickTarget,
  componentContext,
  componentName,
  elementStem,
  lockedTarget,
  matching,
  placeOps,
  propStem,
  toPropName,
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

describe('placing beside a drawn shape', () => {
  it('reads left and width of an element out of flow, and leaves one in flow', () => {
    expect(besideLeft('position: absolute; left: 100px; top: 40px; width: 200px')).toBe('340px');
    expect(besideLeft('left: 100px; width: 200px')).toBeUndefined();
    expect(besideLeft(undefined)).toBeUndefined();
  });

  it('puts an instance of a drawn rectangle to its right, one undo step', () => {
    using c = Canvas.create();
    c.apply(
      {
        type: 'addFrame',
        id: 'f1',
        page: 'p1',
        html: '<div data-uo-name="Rectangle" style="position: absolute; left: 100px; top: 40px; width: 200px; height: 120px"></div>',
      },
      at(1),
    );
    const rect = c.select('f1', 'div').elements[0] ?? '';
    c.apply(
      {
        type: 'createComponent',
        id: 'r1',
        name: 'Rectangle',
        from: { frame: 'f1', element: rect },
      },
      at(2),
    );
    const main = c.select('f1', '[data-uo-component]').elements[0] ?? rect;
    const ops = placeOps('r1', 'Rectangle', { kind: 'after', frame: 'f1', element: main }, 'fx', c);
    const applied = c.apply(ops, at(3));
    const instance = c.select('f1', '[data-uo-instance]').elements[0] ?? '';
    const html = c.elementHtml('f1', instance, { form: 'source' });
    expect(html).toMatch(/left:\s*340px/);
    expect(c.elementHtml('f1', main, { form: 'source' })).toMatch(/left:\s*100px/);
    c.apply(applied.reverse, at(4));
    expect(c.select('f1', '[data-uo-instance]').elements).toHaveLength(0);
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
    expect(
      componentName(elementStem(el('div', { 'data-uo-name': 'Rectangle', class: 'box' })), []),
    ).toBe('Rectangle');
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

describe('the component section', () => {
  it('finds the main around an element, and an instance over it', () => {
    const { c, card } = withCard();
    const title = c.select('f1', '.price-card h3').elements[0] ?? '';
    expect(componentContext(c, 'f1', title)).toMatchObject({
      kind: 'main',
      root: card,
      component: 'c1',
    });
    c.apply({ type: 'insertInstance', frame: 'f2', component: 'c1' }, at(3));
    const inner = c.select('f2', 'h3').elements[0] ?? '';
    const found = componentContext(c, 'f2', inner);
    expect(found).toMatchObject({ kind: 'instance', component: 'c1', element: inner });
    expect(found?.kind === 'instance' && found.part).toBeTruthy();
    const plain = c.select('f1', '.after').elements[0] ?? '';
    expect(componentContext(c, 'f1', plain)).toBeUndefined();
  });

  it('names props as toPropName does, away from the reserved names', () => {
    expect(toPropName('Price Card!')).toBe('price-card');
    expect(toPropName('42 Title')).toBe('title');
    expect(toPropName('***')).toBe('value');
    expect(bindingName({ tag: 'h3', attributes: [{ name: 'class', value: 'card title' }] })).toBe(
      'title',
    );
    expect(bindingName({ tag: 'p', attributes: [{ name: 'class', value: 'style' }] })).toBe(
      'style-value',
    );
  });
});
