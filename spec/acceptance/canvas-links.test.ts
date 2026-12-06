// spec/canvas/links.md through the engine's TypeScript interface: elements that show a link's
// value, how refreshes write into frames, and what keeps linked content.
import { expect, test } from 'vitest';

import { Canvas, CoreError, type Context } from '../../packages/core/src/canvas.ts';

const ana = { id: 'u1', kind: 'person', name: 'Ana' } as const;
const at = (time: number): Context => ({ author: ana, at: time });

function refusal(fn: () => unknown): CoreError {
  try {
    fn();
  } catch (error) {
    expect(error).toBeInstanceOf(CoreError);
    return error as CoreError;
  }
  throw new Error('expected a refusal');
}

function png(width: number, height: number): Uint8Array {
  const bytes = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d];
  bytes.push(...[...'IHDR'].map((c) => c.charCodeAt(0)));
  for (const n of [width, height]) bytes.push(n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255);
  bytes.push(8, 6, 0, 0, 0, 0, 0, 0, 0);
  return Uint8Array.from(bytes);
}

const reference = { file: 'w1', part: 's1', at: { range: 'B4' }, shown: 'Summary!B4' };

/** A canvas with frame F (`<p>` e4, `<div>` e5, `<span>` e6) and link l1 on e4. */
function linkedCanvas(): Canvas {
  const canvas = Canvas.create();
  canvas.apply(
    {
      type: 'addFrame',
      id: 'F',
      page: 'p1',
      html: '<p>old</p><div>box</div><span>s</span>',
    },
    at(1),
  );
  canvas.apply({ type: 'linkElement', frame: 'F', element: 'e4', link: 'l1', reference }, at(2));
  return canvas;
}

const refresh = (value: unknown, checked: number) =>
  ({ type: 'refreshLink', link: 'l1', cached: value, checked }) as const;

test('[CANVAS-LINK-003] linkElement with a new reference makes the link and shows it; one undo removes both', () => {
  using canvas = Canvas.create();
  canvas.apply({ type: 'addFrame', id: 'F', page: 'p1', html: '<p>old</p>' }, at(1));
  const applied = canvas.apply(
    { type: 'linkElement', frame: 'F', element: 'e4', link: 'l1', reference },
    at(2),
  );
  expect(canvas.frameHtml('F')).toBe('<p data-uo-link="l1">Summary!B4</p>');
  expect(canvas.elementLink('F', 'e4')).toBe('l1');
  expect(canvas.links().map((l) => l.id)).toEqual(['l1']);
  canvas.apply(applied.reverse, at(3));
  expect(canvas.frameHtml('F')).toBe('<p>old</p>');
  expect(canvas.links()).toEqual([]);
  expect(canvas.elementLink('F', 'e4')).toBeNull();
});

test('[CANVAS-LINK-002] [CANVAS-LINK-003] a refresh writes the value into each frame naming the link, locked ones too', () => {
  using canvas = linkedCanvas();
  canvas.apply({ type: 'duplicateFrames', frames: [{ frame: 'F', id: 'G' }] }, at(3));
  canvas.apply({ type: 'updateFrame', frame: 'G', locked: true }, at(4));
  const updatedBy = canvas.frame('G').updatedBy;
  const applied = canvas.apply(
    refresh({ type: 'value', value: 1200, text: '$1,200.00' }, 5),
    at(5),
  );
  expect(canvas.frameHtml('F')).toBe(
    '<p data-uo-link="l1">$1,200.00</p><div>box</div><span>s</span>',
  );
  expect(canvas.frameHtml('G')).toContain('<p data-uo-link="l1">$1,200.00</p>');
  expect(canvas.frame('G').updatedBy).toEqual(updatedBy);
  expect(
    applied.changes.filter((c) => c.kind === 'frame.html').map((c) => [c.frame, c.cause]),
  ).toEqual([
    ['F', 'link'],
    ['G', 'link'],
  ]);
  expect(canvas.links({ frame: 'G' })[0]?.uses).toEqual([{ frame: 'G', element: 'e4' }]);
  canvas.apply(applied.reverse, at(6));
  expect(canvas.frameHtml('F')).toContain('<p data-uo-link="l1">Summary!B4</p>');
});

test('[CANVAS-LINK-004] linked content is refused to edits until the link is broken', () => {
  using canvas = linkedCanvas();
  expect(
    refusal(() =>
      canvas.apply({ type: 'setText', frame: 'F', element: 'e4', index: 0, text: 'x' }, at(3)),
    ).code,
  ).toBe('linked');
  canvas.apply({ type: 'breakLink', frame: 'F', element: 'e4' }, at(3));
  expect(canvas.elementLink('F', 'e4')).toBeNull();
  expect(canvas.links().map((l) => l.id)).toEqual(['l1']);
  canvas.apply({ type: 'setText', frame: 'F', element: 'e4', index: 0, text: 'x' }, at(4));
  expect(canvas.frameHtml('F')).toBe('<p>x</p><div>box</div><span>s</span>');
});

test('[CANVAS-LINK-004] a whole-document write keeps linked content, with an issue', () => {
  using canvas = linkedCanvas();
  const applied = canvas.apply(
    { type: 'setDocument', frame: 'F', html: '<p data-uo-link="l1">changed</p>' },
    at(3),
  );
  expect(canvas.frameHtml('F')).toBe('<p data-uo-link="l1">Summary!B4</p>');
  expect(applied.issues.map((i) => i.code)).toContain('linked_content_kept');
});

test('[CANVAS-LINK-002] a table value writes a table into a div; a span cannot show it', () => {
  using canvas = linkedCanvas();
  canvas.apply({ type: 'breakLink', frame: 'F', element: 'e4' }, at(3));
  canvas.apply({ type: 'linkElement', frame: 'F', element: 'e5', link: 'l1' }, at(4));
  const table = {
    type: 'table',
    columns: [{ name: 'Name' }, { name: 'Total' }],
    rows: [[{ text: 'A' }, { text: '1' }]],
  };
  canvas.apply(refresh(table, 5), at(5));
  expect(canvas.frameHtml('F')).toContain(
    '<div data-uo-link="l1"><table><thead><tr><th scope="col">Name</th><th scope="col">Total</th></tr></thead><tbody><tr><td>A</td><td>1</td></tr></tbody></table></div>',
  );
  canvas.apply({ type: 'linkElement', frame: 'F', element: 'e6', link: 'l1' }, at(6));
  expect(canvas.links()[0]?.error).toBe('wrongKind');
  expect(canvas.frameHtml('F')).toContain('<span data-uo-link="l1">s</span>');
});

test('[CANVAS-LINK-002] a picture value writes an image; a new picture deletes the old asset when unused', () => {
  using canvas = Canvas.create();
  canvas.apply(
    [
      { type: 'addFrame', id: 'F', page: 'p1', html: '<img alt="">' },
      { type: 'addAsset', id: 'a1', name: 'one.png', mime: 'image/png', bytes: png(1, 1) },
      { type: 'addAsset', id: 'a2', name: 'two.png', mime: 'image/png', bytes: png(2, 2) },
    ],
    at(1),
  );
  canvas.apply({ type: 'linkElement', frame: 'F', element: 'e4', link: 'l1', reference }, at(2));
  canvas.apply(refresh({ type: 'picture', asset: 'a1', alt: 'Chart' }, 3), at(3));
  expect(canvas.frameHtml('F')).toBe('<img alt="Chart" data-uo-link="l1" src="asset:a1">');
  canvas.apply(refresh({ type: 'picture', asset: 'a2', alt: 'Chart' }, 4), at(4));
  expect(canvas.frameHtml('F')).toContain('src="asset:a2"');
  expect(canvas.assets().map((a) => a.id)).toEqual(['a2']);
});

test('[CANVAS-LINK-005] an element naming no link is an issue', () => {
  using canvas = Canvas.create();
  const applied = canvas.apply(
    { type: 'addFrame', id: 'F', page: 'p1', html: '<p data-uo-link="nope">x</p>' },
    at(1),
  );
  expect(applied.issues.find((i) => i.code === 'unknown_link')).toMatchObject({
    frame: 'F',
    element: 'e4',
    id: 'nope',
  });
});

test('[CANVAS-LINK-003] linking the head or inside a linked element is refused', () => {
  using canvas = linkedCanvas();
  expect(
    refusal(() =>
      canvas.apply({ type: 'linkElement', frame: 'F', element: 'e2', link: 'l1' }, at(3)),
    ).code,
  ).toBe('invalid_value');
  expect(
    refusal(() =>
      canvas.apply({ type: 'linkElement', frame: 'F', element: 'e9', link: 'l1' }, at(3)),
    ).code,
  ).toBe('not_found');
});

test('[CANVAS-LINK-007] linkValue gives an anchor’s paragraphs, table or picture; a gone element is missingAddress', () => {
  using canvas = Canvas.create();
  const bytes = png(3, 2);
  canvas.apply(
    [
      {
        type: 'addFrame',
        id: 'F',
        page: 'p1',
        html: '<div><h3>Title</h3><p>One <b>two</b></p></div><table><thead><tr><th>A</th><th>B</th></tr></thead><tbody><tr><td>1</td><td>2</td></tr></tbody></table><img src="asset:a1" alt="Logo">',
      },
      { type: 'addAsset', id: 'a1', name: 'a.png', mime: 'image/png', bytes },
      { type: 'addAnchor', id: 'n1', frame: 'F', element: 'e4' },
      { type: 'addAnchor', id: 'n2', frame: 'F', element: 'e8' },
      { type: 'addAnchor', id: 'n3', frame: 'F', element: 'e17' },
    ],
    at(1),
  );
  expect(canvas.linkValue('n1')).toEqual({
    type: 'text',
    paragraphs: [{ text: 'Title', style: 'Heading 3' }, { text: 'One two' }],
  });
  expect(canvas.linkValue('n2')).toEqual({
    type: 'table',
    header: true,
    columns: [{ name: 'A' }, { name: 'B' }],
    rows: [[{ text: '1' }, { text: '2' }]],
  });
  expect(canvas.linkValue('n3')).toEqual({
    type: 'picture',
    format: 'png',
    width: 3,
    height: 2,
    asset: 'a1',
    alt: 'Logo',
    bytes,
  });
  canvas.apply({ type: 'setDocument', frame: 'F', html: '<p>gone</p>' }, at(2));
  expect(refusal(() => canvas.linkValue('n3')).code).toBe('missingAddress');
});

test('[CANVAS-LINK-009] a refresh with picture bytes adds the asset under the given id; its reverse takes both back', () => {
  using canvas = Canvas.create();
  canvas.apply({ type: 'addFrame', id: 'F', page: 'p1', html: '<img alt="">' }, at(1));
  canvas.apply({ type: 'linkElement', frame: 'F', element: 'e4', link: 'l1', reference }, at(2));
  const applied = canvas.apply(
    {
      ...refresh({ type: 'picture', format: 'png', asset: 'pic1', alt: 'Chart' }, 3),
      bytes: png(4, 4),
    },
    at(3),
  );
  expect(canvas.assets().map((a) => [a.id, a.mime])).toEqual([['pic1', 'image/png']]);
  expect(canvas.frameHtml('F')).toContain('src="asset:pic1"');
  canvas.apply(applied.reverse, at(4));
  expect(canvas.assets()).toEqual([]);
  expect(canvas.frameHtml('F')).not.toContain('asset:pic1');
});

test('[CANVAS-LINK-003] a reference not in the LINK-REF-001 shape is refused', () => {
  using canvas = Canvas.create();
  canvas.apply({ type: 'addFrame', id: 'F', page: 'p1', html: '<p>x</p>' }, at(1));
  for (const bad of [
    {},
    { file: '' },
    { ...reference, extra: 1 },
    { ...reference, at: { cell: 'B4' } },
  ]) {
    expect(
      refusal(() =>
        canvas.apply(
          { type: 'linkElement', frame: 'F', element: 'e4', link: 'l1', reference: bad as never },
          at(2),
        ),
      ).code,
    ).toBe('invalid_value');
  }
});

test('[CANVAS-LINK-006] a removed anchor’s id is never used again, also after a reload', () => {
  using canvas = Canvas.create();
  canvas.apply(
    [
      { type: 'addFrame', id: 'F', page: 'p1', html: '<p>x</p>' },
      { type: 'addAnchor', id: 'n1', frame: 'F', element: 'e4' },
    ],
    at(1),
  );
  canvas.apply({ type: 'removeAnchor', anchor: 'n1' }, at(2));
  const again = { type: 'addAnchor', id: 'n1', frame: 'F', element: 'e4' } as const;
  expect(refusal(() => canvas.apply(again, at(3))).code).toBe('duplicate_id');
  using reloaded = Canvas.fromJson(canvas.toJson());
  expect(refusal(() => reloaded.apply(again, at(3))).code).toBe('duplicate_id');
});
