/* oxlint-disable unicorn/consistent-function-scoping -- test helpers sit by their tests */
import { describe, expect, it } from 'vitest';

import { Canvas, type Context, type ThreadView } from '../../../../../packages/core/src/canvas.ts';
import {
  anchorAt,
  authorColor,
  initialsOf,
  deleteOps,
  elementPin,
  hasPin,
  intoFrame,
  outOfFrame,
  paneThreads,
  pinPoint,
  postable,
  relativeTime,
  sameAnchor,
  whereLabel,
} from './logic.ts';

const ana = { id: 'u1', kind: 'person', name: 'Ana' } as const;
const at = (time: number): Context => ({ author: ana, at: time });
const frame = { x: 100, y: 50, width: 200, height: 100, rotation: 0 };

describe('frame points', () => {
  it('round-trips through a turned frame', () => {
    const turned = { ...frame, rotation: 90 };
    const p = { x: 10, y: 20 };
    const out = outOfFrame(turned, p);
    // Turned 90° about (200, 100): the frame's top-left corner is at (250, 0).
    const corner = outOfFrame(turned, { x: 0, y: 0 });
    expect(corner.x).toBeCloseTo(250);
    expect(corner.y).toBeCloseTo(0);
    const back = intoFrame(turned, out);
    expect(back.x).toBeCloseTo(10);
    expect(back.y).toBeCloseTo(20);
  });
});

describe('pins', () => {
  const anchor = {
    kind: 'element',
    frame: 'f',
    element: 'e',
    point: { x: 30, y: 40 },
    origin: { x: 20, y: 30 },
  } as const;
  it('stay at the point while the element has not moved', () => {
    expect(elementPin(anchor, { x: 20.4, y: 30 })).toEqual({ x: 30, y: 40 });
  });
  it("go to the element's top-left once it moved", () => {
    expect(elementPin(anchor, { x: 25, y: 30 })).toEqual({ x: 25, y: 30 });
  });
  it('sit on the page for frame and page threads', () => {
    const frames = new Map([['f', frame]]);
    const base = { id: 't', resolved: false, messages: [], page: 'p', detached: false };
    expect(
      pinPoint({ ...base, anchor: { kind: 'frame', frame: 'f', x: 5, y: 6 } }, frames),
    ).toEqual({ x: 105, y: 56 });
    expect(pinPoint({ ...base, anchor: { kind: 'page', page: 'p', x: 5, y: 6 } }, frames)).toEqual({
      x: 5,
      y: 6,
    });
    expect(
      pinPoint(
        { ...base, detached: true, anchor: { kind: 'page', page: 'p', x: 5, y: 6 } },
        frames,
      ),
    ).toBeUndefined();
  });
  it('are left off resolved threads unless the filter is Resolved', () => {
    const thread: ThreadView = {
      id: 't',
      resolved: true,
      messages: [],
      page: 'p',
      detached: false,
      anchor: { kind: 'page', page: 'p', x: 0, y: 0 },
    };
    expect(hasPin(thread, 'all')).toBe(false);
    expect(hasPin(thread, 'resolved')).toBe(true);
    expect(hasPin({ ...thread, resolved: false }, 'active')).toBe(true);
  });
});

describe('anchoring a click', () => {
  const frames = [
    { id: 'back', ...frame, hidden: false },
    { id: 'front', ...frame, x: 150, hidden: false },
  ];
  const probe = (hit: boolean) => async (_frame: string, p: { x: number; y: number }) =>
    hit ? { element: 'e7', rect: { x: p.x - 3, y: p.y - 4 } } : null;
  it('on the bare page is a page anchor', async () => {
    expect(await anchorAt('p', frames, { x: 5, y: 5 }, probe(true))).toEqual({
      kind: 'page',
      page: 'p',
      x: 5,
      y: 5,
    });
  });
  it("on the frontmost frame's background is a frame anchor in its px", async () => {
    expect(await anchorAt('p', frames, { x: 160, y: 60 }, probe(false))).toEqual({
      kind: 'frame',
      frame: 'front',
      x: 10,
      y: 10,
    });
  });
  it('on an element keeps the point and the element top-left', async () => {
    expect(await anchorAt('p', frames, { x: 160, y: 60 }, probe(true))).toEqual({
      kind: 'element',
      frame: 'front',
      element: 'e7',
      point: { x: 10, y: 10 },
      origin: { x: 7, y: 6 },
    });
  });
  it('hits a turned frame in its own axes', async () => {
    // 200 × 100 turned 90° about (200, 100) covers x 150..250, y 0..200.
    const turned = [{ id: 't', ...frame, rotation: 90, hidden: false }];
    const a = await anchorAt('p', turned, { x: 240, y: 10 }, probe(false));
    expect(a).toMatchObject({ kind: 'frame', frame: 't' });
    expect(await anchorAt('p', turned, { x: 290, y: 60 }, probe(false))).toMatchObject({
      kind: 'page',
    });
  });
});

describe('the pane', () => {
  function canvas() {
    const c = Canvas.create();
    c.apply({ type: 'addFrame', id: 'f1', page: 'p1', html: '<button>b</button>' }, at(1));
    const page = (x: number) => ({ kind: 'page', page: 'p1', x, y: 0 }) as const;
    c.apply({ type: 'addComment', id: 'a', anchor: page(1), text: 'A' }, at(2));
    c.apply({ type: 'addComment', id: 'b', anchor: page(2), text: 'B' }, at(3));
    c.apply({ type: 'addComment', id: 'c', anchor: page(3), text: 'C' }, at(4));
    c.apply({ type: 'replyComment', comment: 'a', id: 'a1', text: 'again' }, at(5));
    c.apply({ type: 'resolveThread', comment: 'b', resolved: true }, at(6));
    return c;
  }
  it('lists newest activity first, filtered', () => {
    using c = canvas();
    expect(paneThreads(c, 'p1', 'all').map((t) => t.id)).toEqual(['b', 'a', 'c']);
    expect(paneThreads(c, 'p1', 'resolved').map((t) => t.id)).toEqual(['b']);
    expect(paneThreads(c, 'p1', 'active').map((t) => t.id)).toEqual(['a', 'c']);
  });
  it('deletes all resolved threads in one batch', () => {
    using c = canvas();
    const applied = c.apply(deleteOps(c, 'p1', 'resolved'), at(7));
    expect(c.comments().map((t) => t.id)).toEqual(['a', 'c']);
    c.apply(applied.reverse, at(8));
    expect(c.comments().map((t) => t.id)).toEqual(['a', 'b', 'c']);
    expect(deleteOps(c, 'p1', 'all')).toHaveLength(3);
  });
});

describe('text and anchors', () => {
  it('posts 1–4000 characters that are not only whitespace', () => {
    expect(postable(' \n')).toBe(false);
    expect(postable('x'.repeat(4000))).toBe(true);
    expect(postable('x'.repeat(4001))).toBe(false);
  });
  it('compares anchors by where they pin', () => {
    expect(
      sameAnchor(
        { kind: 'frame', frame: 'f', x: 1, y: 2 },
        { kind: 'frame', frame: 'f', x: 1, y: 2 },
      ),
    ).toBe(true);
    expect(
      sameAnchor(
        { kind: 'frame', frame: 'f', x: 1, y: 2 },
        { kind: 'page', page: 'f', x: 1, y: 2 },
      ),
    ).toBe(false);
  });
});

describe('authors', () => {
  it('gives initials of the first and last words, and one colour per id', () => {
    expect(initialsOf('Ana Maria Lopez')).toBe('AL');
    expect(initialsOf('you')).toBe('Y');
    expect(initialsOf('  ')).toBe('?');
    expect(authorColor('u1')).toBe(authorColor('u1'));
    expect(authorColor('u1')).toMatch(/^#[0-9a-f]{6}$/);
  });
});

describe('CANVAS-COMMENT-010: rows', () => {
  it('say when in words', () => {
    const now = new Date(2026, 11, 7, 12, 0).getTime();
    expect(relativeTime(now - 20_000, now)).toBe('just now');
    expect(relativeTime(now - 5 * 60_000, now)).toBe('5 min ago');
    expect(relativeTime(now - 3 * 3_600_000, now)).toBe('3 hr ago');
    expect(relativeTime(now - 86_400_000, now)).toBe('1 day ago');
    expect(relativeTime(now - 3 * 86_400_000, now)).toBe('3 days ago');
    expect(relativeTime(new Date(2026, 2, 4).getTime(), now)).toMatch(/4/);
    expect(relativeTime(new Date(2025, 2, 4).getTime(), now)).toMatch(/2025/);
    // A clock a little behind says "just now", not a time to come.
    expect(relativeTime(now + 5_000, now)).toBe('just now');
  });

  it("name an element's layer in its frame, and a frame thread's frame", () => {
    using c = Canvas.create();
    c.apply(
      {
        type: 'addFrame',
        id: 'f',
        page: 'p1',
        name: 'Checkout',
        html: '<button data-uo-name="Pay button">Pay</button>',
      },
      at(1),
    );
    const button = c.select('f', 'button').elements[0] ?? '';
    const anchor = { kind: 'element', frame: 'f', element: button, point: { x: 1, y: 1 } } as const;
    c.apply({ type: 'addComment', id: 'a', anchor, text: 'A' }, at(2));
    c.apply(
      { type: 'addComment', id: 'b', anchor: { kind: 'frame', frame: 'f', x: 1, y: 1 }, text: 'B' },
      at(3),
    );
    const threads = c.comments({ page: 'p1', status: 'all' });
    const where = (id: string) => whereLabel(c, threads.find((t) => t.id === id) as ThreadView);
    expect(where('a')).toBe('Pay button in Checkout');
    expect(where('b')).toBe('Checkout');
  });
});
