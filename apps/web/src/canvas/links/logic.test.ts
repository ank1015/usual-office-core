import { describe, expect, it } from 'vitest';

import { Canvas, type Context } from '../../../../../packages/core/src/canvas.ts';
import {
  breakAllOps,
  canShow,
  changes,
  errorText,
  pageLinks,
  pasteLinkOps,
  refreshOp,
} from './logic.ts';

const ana = { id: 'u1', kind: 'person', name: 'Ana' } as const;
const at = (time: number): Context => ({ author: ana, at: time });
const reference = {
  file: 'book',
  part: 'sheet1',
  at: { anchor: 'n1' },
  shown: 'Summary#B4',
};

describe('what an element can show', () => {
  it('follows CANVAS-LINK-002', () => {
    expect(canShow('p', 'value')).toBe(true);
    expect(canShow('img', 'value')).toBe(false);
    expect(canShow('span', 'table')).toBe(false);
    expect(canShow('div', 'table')).toBe(true);
    expect(canShow('table', 'text')).toBe(false);
    expect(canShow('img', 'picture')).toBe(true);
  });
  it('words the kind errors', () => {
    expect(errorText('wrongKind', 'x', { type: 'table' })).toBe("This element can't show a table.");
    expect(errorText('wrongKind', 'x', { type: 'picture' })).toBe(
      'Only a picture element can show a picture.',
    );
    expect(errorText(undefined, 'x')).toBeUndefined();
  });
});

describe('Paste Link', () => {
  it("shows the cell's text in the p, in one batch", () => {
    using c = Canvas.create();
    c.apply({ type: 'addFrame', id: 'f1', page: 'p1', html: '<p>old</p>' }, at(1));
    const element = c.select('f1', 'p').elements[0] ?? '';
    const value = { type: 'value', value: 1200, text: '$1,200.00' };
    const applied = c.apply(
      pasteLinkOps({ frame: 'f1', element }, 'l1', reference, value, 5),
      at(2),
    );
    expect(c.frameHtml('f1')).toContain('data-uo-link="l1">$1,200.00</p>');
    c.apply(applied.reverse, at(3));
    expect(c.links()).toHaveLength(0);
    expect(c.frameHtml('f1')).toContain('<p>old</p>');
  });
  it('refreshes only on a change, and breaks every use', () => {
    using c = Canvas.create();
    c.apply({ type: 'addFrame', id: 'f1', page: 'p1', html: '<p>a</p><h2>b</h2>' }, at(1));
    const [p, h2] = c.select('f1', 'p, h2').elements;
    c.apply(
      [
        ...pasteLinkOps({ frame: 'f1', element: p ?? '' }, 'l1', reference, {
          type: 'value',
          value: 1,
        }),
        { type: 'linkElement', frame: 'f1', element: h2 ?? '', link: 'l1' },
      ],
      at(2),
    );
    const [view] = pageLinks(c, 'p1');
    if (!view) throw new Error('no link');
    expect(changes(view, { value: { type: 'value', value: 1 } })).toBe(false);
    expect(changes(view, { value: { type: 'value', value: 2 } })).toBe(true);
    expect(
      changes(
        { ...view, cached: { value: 1, type: 'value' } },
        { value: { type: 'value', value: 1 } },
      ),
    ).toBe(false);
    c.apply(refreshOp(view, { value: { type: 'value', value: 2 } }, 9), at(3));
    expect(c.frameHtml('f1').match(/>2</g)).toHaveLength(2);
    c.apply(breakAllOps(view), at(4));
    expect(c.frameHtml('f1')).not.toContain('data-uo-link');
  });
});
