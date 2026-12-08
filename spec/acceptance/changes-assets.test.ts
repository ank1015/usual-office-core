// spec/changes CHANGE-ASSET-001 and CHANGE-ASSET-002 through the engine's TypeScript interface:
// a picture is kept as `{ asset, format }`, its bytes beside the content, added before an
// operation names them.
import { expect, test } from 'vitest';

import {
  addAsset,
  assetBytes,
  docFromDocx,
  Document as LocalDocument,
  namedAssets,
} from '../../packages/core/src/index.ts';
import { Workbook } from '../../packages/core/src/sheets.ts';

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

const memo = () => {
  const book = LocalDocument.create();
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
  expect(assetBytes(GIF_ID)).toEqual(bytesOf(GIF));

  // Written with its bytes, the file holds each once, under `assets`.
  const carried = JSON.parse(book.toJsonWithAssets()) as { assets: Record<string, string> };
  expect(carried.assets).toEqual({ [GIF_ID]: GIF });
});

test('[CHANGE-ASSET-001] a file from before assets loads with its pictures’ bytes moved beside it', () => {
  const old = JSON.stringify({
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
              text: '￼',
              object: { kind: 'picture', format: 'gif', bytes: GIF, width: 12, height: 12 },
            },
          ],
        },
      ],
    },
  });
  using book = LocalDocument.fromJson(old);
  expect(book.assetIds()).toEqual([GIF_ID]);
  expect(book.toJson()).toContain(`"asset":"${GIF_ID}"`);
  expect(book.toJson()).not.toContain('"bytes"');
  // Its Word file still has the picture.
  const read = docFromDocx(book.docx('Old'));
  expect(namedAssets(JSON.stringify(read.doc))).toEqual([GIF_ID]);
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
  expect(() => addAsset(png, 'gif')).toThrow();
  const asset = addAsset(png, 'png');
  expect(assetBytes(asset)).toEqual(png);
  book.apply(insert(asset, 'png'));
  expect(book.assetIds()).toEqual([asset]);
});

test('[CHANGE-ASSET-001] a workbook names its pictures too, and loads one from before assets', () => {
  using book = Workbook.create();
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

  // The file as a version before assets wrote it: the bytes in the picture.
  const old = file.replace(`"asset":"${GIF_ID}"`, `"bytes":"${GIF}"`);
  using reopened = Workbook.fromJson(old);
  expect(reopened.assetIds()).toEqual([GIF_ID]);
  expect(reopened.toJson()).toBe(file);
});

test('[CHANGE-ASSET-002] Word and Excel export read the bytes, and import adds them', () => {
  using book = memo();
  book.apply(insert(book.addAsset(bytesOf(GIF), 'gif')));
  const read = docFromDocx(book.docx('Pictured'));
  expect(namedAssets(JSON.stringify(read.doc))).toEqual([GIF_ID]);

  using grid = Workbook.create();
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
  const { content } = Workbook.readXlsx(grid.toXlsx().bytes);
  using back = Workbook.fromJson(content);
  expect(back.assetIds()).toEqual([asset]);
  expect(assetBytes(asset)).toEqual(png);
});
