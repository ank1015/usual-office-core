// spec/changes CHANGE-ASSET-001 to CHANGE-ASSET-003 through the engine's TypeScript interface:
// a picture is kept as `{ asset, format }`, its bytes beside the content, added before an
// operation names them; a canvas change names its assets' bytes the same way.
import { expect, test } from 'vitest';

import { AssetStore, namedAssets } from '../../packages/core/src/index.ts';
import { docFromDocx, Document as LocalDocument } from '../../packages/core/src/docs.ts';
import { Canvas } from '../../packages/core/src/canvas.ts';
import { Sheets } from '../../packages/core/src/sheets.ts';

/** A 1×1 GIF, and its SHA-256 as `shasum -a 256` gives it. */
const GIF = 'R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
const GIF_ID = 'ef1955ae757c8b966c83248350331bd3a30f658ced11f387f8ebf05ab3368629';
const bytesOf = (base64: string) => Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));

/** A PNG no other test adds: its bytes are this page's only once added. */
function freshPng() {
  const bytes = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 0, 0, 0, 0, 0]);
  crypto.getRandomValues(bytes.subarray(8));
  return bytes;
}

/** The bytes of the workbook these tests' pictures are in, which its tabs share. */
const assets = new AssetStore();

const memo = () => {
  const book = LocalDocument.create({ assets });
  book.apply({ type: 'setDoc', paragraphs: [{ id: 'p1', style: 'Normal', runs: [] }] });
  return book;
};
const insert = (asset: string, format: 'gif' | 'png' = 'gif') =>
  ({
    type: 'insertText',
    paragraph: 'p1',
    at: 0,
    text: '￼',
    marks: { object: { kind: 'picture', format, asset, width: 12, height: 12 } },
  }) as const;

test('[CHANGE-ASSET-001] a document names its picture by the SHA-256 of the bytes it keeps beside it', () => {
  using book = memo();
  const asset = book.addAsset(bytesOf(GIF), 'gif');
  expect(asset).toBe(GIF_ID);
  book.apply(insert(asset));
  const file = book.toJson();
  expect(file).toContain(`"asset":"${GIF_ID}"`);
  expect(file).not.toContain(GIF);
  expect(book.assetIds()).toEqual([GIF_ID]);
  expect(namedAssets(file)).toEqual([GIF_ID]);
  expect(book.assetStore.get(GIF_ID)).toEqual(bytesOf(GIF));

  // Written with its bytes, the file holds each once, under `assets`.
  const carried = JSON.parse(book.toJsonWithAssets()) as { assets: Record<string, string> };
  expect(carried.assets).toEqual({ [GIF_ID]: GIF });
});

test('[CHANGE-ASSET-001] a file written with top-level assets loads its pictures, and rejects legacy inline bytes', () => {
  const withAssets = JSON.stringify({
    version: 1,
    doc: {
      page: { width: 612, height: 792, margins: { top: 72, right: 72, bottom: 72, left: 72 } },
      blocks: [
        {
          kind: 'paragraph',
          id: 'p1',
          style: 'Normal',
          runs: [
            {
              text: '\uFFFC',
              object: { kind: 'picture', format: 'gif', asset: GIF_ID, width: 12, height: 12 },
            },
          ],
        },
      ],
    },
    assets: { [GIF_ID]: GIF },
  });
  using book = LocalDocument.fromJson(withAssets);
  expect(book.assetIds()).toEqual([GIF_ID]);
  expect(book.toJson()).toContain(`"asset":"${GIF_ID}"`);
  expect(book.toJson()).not.toContain('"bytes"');
  // Its Word file still has the picture.
  const read = docFromDocx(book.docx('Carried'), assets);
  expect(namedAssets(JSON.stringify(read.doc))).toEqual([GIF_ID]);

  // Legacy inline base64 `bytes` on a picture is refused.
  const legacy = withAssets.replace(`"asset":"${GIF_ID}"`, `"bytes":"${GIF}"`);
  expect(() => LocalDocument.fromJson(legacy)).toThrow();
});

test('[CHANGE-ASSET-001] an operation that inserts a picture carries only the asset, added first', () => {
  using book = memo();
  const png = freshPng();
  // Bytes this page never had: refused, nothing changed.
  const before = book.toJson();
  const absent = 'a'.repeat(64);
  expect(() => book.apply(insert(absent, 'png'))).toThrow();
  expect(book.toJson()).toBe(before);
  // The bytes themselves are not an asset.
  expect(() =>
    book.apply({
      ...insert(GIF_ID),
      marks: { object: { kind: 'picture', format: 'gif', bytes: GIF, width: 1, height: 1 } },
    } as never),
  ).toThrow();
  // Bytes are checked against the format they are added for.
  expect(() => assets.put(png, 'gif')).toThrow();
  const asset = assets.put(png, 'png');
  expect(assets.get(asset)).toEqual(png);
  book.apply(insert(asset, 'png'));
  expect(book.assetIds()).toEqual([asset]);
});

test('[CHANGE-ASSET-001] a workbook names its pictures too, and carries them in top-level assets', () => {
  using book = Sheets.create({ assets });
  const sheet = book.sheets()[0]?.id ?? '';
  const drawing = (asset: string) =>
    ({
      type: 'setDrawing',
      sheet,
      drawing: {
        id: 'image',
        placement: { type: 'inCell', cell: { row: 0, col: 0 } },
        content: { type: 'picture', format: 'gif', asset },
      },
    }) as const;
  expect(() => book.apply(drawing('b'.repeat(64)))).toThrow();
  book.apply(drawing(book.addAsset(bytesOf(GIF), 'gif')));
  const file = book.toJson();
  expect(file).toContain(`"asset":"${GIF_ID}"`);
  expect(file).not.toContain(GIF);
  expect(book.assetIds()).toEqual([GIF_ID]);

  // Written with its assets, the workbook carries the bytes in its top-level `assets` map.
  using reopened = Sheets.fromJson(book.toJsonWithAssets());
  expect(reopened.assetIds()).toEqual([GIF_ID]);
  expect(reopened.toJson()).toBe(file);

  // Legacy inline base64 `bytes` on a drawing picture is refused.
  const legacy = file.replace(`"asset":"${GIF_ID}"`, `"bytes":"${GIF}"`);
  expect(() => Sheets.fromJson(legacy)).toThrow();
});

test('[CHANGE-ASSET-002] Word and Excel export read the bytes, and import adds them', () => {
  using book = memo();
  book.apply(insert(book.addAsset(bytesOf(GIF), 'gif')));
  const read = docFromDocx(book.docx('Pictured'), assets);
  expect(namedAssets(JSON.stringify(read.doc))).toEqual([GIF_ID]);

  using grid = Sheets.create({ assets });
  const sheet = grid.sheets()[0]?.id ?? '';
  const png = freshPng();
  const asset = grid.addAsset(png, 'png');
  grid.apply({
    type: 'setDrawing',
    sheet,
    drawing: {
      id: 'image',
      placement: {
        type: 'overCells',
        anchor: { row: 0, col: 0, dx: 0, dy: 0 },
        width: 20,
        height: 20,
      },
      content: { type: 'picture', format: 'png', asset },
    },
  });
  // Read into a workbook of its own, the import adds the bytes to that workbook's store.
  const into = new AssetStore();
  const { content } = Sheets.readXlsx(grid.toXlsx().bytes, '', into);
  using back = Sheets.fromJson(content, { assets: into });
  expect(back.assetIds()).toEqual([asset]);
  expect(into.get(asset)).toEqual(png);
});

/** A canvas asset whose bytes a change names by their asset ID (CHANGE-ASSET-003). */
const named = (asset: string) =>
  ({
    type: 'addAsset',
    id: 'a1',
    name: 'Dot',
    mime: 'image/png',
    bytes: { asset } as unknown as Uint8Array,
  }) as const;

test('[CHANGE-ASSET-003] a canvas change names an asset’s bytes by their ID, added first', () => {
  using canvas = Canvas.create({ assets });
  const context = { author: { id: 'p', kind: 'person', name: 'P' }, at: 1 } as const;
  const png = freshPng();
  // Bytes this page was never given: refused, nothing changed.
  expect(() => canvas.apply(named('c'.repeat(64)), context)).toThrow(/were not added/);
  expect(canvas.assets()).toEqual([]);
  // Not an asset ID: refused.
  expect(() => canvas.apply(named('A'.repeat(64)), context)).toThrow();
  // Added first, the canvas holds the bytes themselves.
  const id = assets.put(png);
  canvas.apply(named(id), context);
  expect(canvas.assets().map((a) => a.id)).toEqual(['a1']);
  expect(canvas.assetBytes('a1')).toEqual(png);
  // Its content is written without them; it is read back with them by its own asset IDs.
  using again = Canvas.fromJson(
    canvas.toJson({ assetData: false }),
    new Map([['a1', assets.get(id) ?? new Uint8Array()]]),
  );
  expect(again.assetBytes('a1')).toEqual(png);
});
