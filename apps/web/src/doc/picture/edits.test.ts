import { addAsset, type Op, Document as LocalDocument } from '@usual-office/core';
import { assert, expect, test } from 'vitest';

import { backspace, deleteForward } from '../edits.ts';
import { caretAt, DocIndex, marksAt, stylesByName, textOf } from '../model.ts';
import { editPicture, insertPictures, pictureAt, pictureSelection, resized } from './edits.ts';
import type { Picture } from './files.ts';

const documentId = 'doc';
const limit = { width: 468, height: 648 };
const place = { paragraph: 'p1', at: 1 };
const picture: Picture = {
  kind: 'picture',
  format: 'gif',
  // A picture names its bytes, added first (CHANGE-ASSET-001).
  asset: addAsset(
    Uint8Array.from(atob('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7'), (c) =>
      c.charCodeAt(0),
    ),
    'gif',
  ),
  width: 936,
  height: 360,
};

function addDoc(book: LocalDocument) {
  book.apply({ type: 'insertText', paragraph: place.paragraph, at: 0, text: 'AB' });
}

function envelope(book: LocalDocument, ops: Op[]): Op[] {
  return book.apply(ops);
}

test('several pictures replace a selection in one change and each occupies one place', () => {
  using book = LocalDocument.create();
  addDoc(book);
  const styles = stylesByName(book.docStyles());
  const index = () => new DocIndex(book.view());
  const first = () => {
    const paragraph = index().paragraph(place.paragraph);
    assert(paragraph);
    return paragraph;
  };
  const before = book.toJson();
  const insert = insertPictures(index(), pictureSelection(place), styles, [picture, picture]);
  assert(insert);
  expect(insert.selection).toEqual(caretAt({ ...place, at: 3 }));
  const reverse = envelope(book, insert.ops);
  expect(textOf(first())).toBe('A\uFFFC\uFFFC');
  expect(pictureAt(first(), 1)).toMatchObject({ width: 468, height: 180 });
  expect(marksAt(first(), 3)).toEqual({});
  expect(backspace(index(), documentId, insert.selection)?.ops).toEqual([
    { type: 'deleteText', paragraph: place.paragraph, from: 2, to: 3 },
  ]);
  expect(deleteForward(index(), caretAt(place))?.ops).toEqual([
    { type: 'deleteText', paragraph: place.paragraph, from: 1, to: 2 },
  ]);
  envelope(book, reverse);
  expect(book.toJson()).toBe(before);
});

test('resizing and alt text edits undo independently and leave adjacent text alone', () => {
  using book = LocalDocument.create();
  addDoc(book);
  const styles = stylesByName(book.docStyles());
  const index = () => new DocIndex(book.view());
  const first = () => {
    const paragraph = index().paragraph(place.paragraph);
    assert(paragraph);
    return paragraph;
  };
  const insert = insertPictures(index(), caretAt(place), styles, [picture]);
  assert(insert);
  envelope(book, insert.ops);

  const resize = editPicture(index(), place, styles, {
    size: resized({ width: 468, height: 180 }, -234, -90, 1, 1, limit),
  });

  const resizeOp = resize?.ops[0];
  assert(resize && resizeOp);

  envelope(book, resize.ops);
  const alt = editPicture(index(), place, styles, { alt: 'A pixel' });
  assert(alt);
  const undoAlt = book.apply(alt.ops);
  expect(textOf(first())).toBe('A\uFFFCB');
  expect(pictureAt(first(), 1)).toMatchObject({ width: 234, height: 90, alt: 'A pixel' });
  envelope(book, undoAlt);
  expect(pictureAt(first(), 1)).toEqual({ ...picture, width: 234, height: 90 });
});

test('corner resizing respects pointer direction and keeps positive dimensions', () => {
  const size = { width: 100, height: 50 };
  expect(resized(size, -20, -10, 0, 0, limit)).toEqual({ width: 120, height: 60 });
  expect(resized(size, -200, -100, 1, 1, limit)).toEqual({ width: 30, height: 15 });
});

test('a side drag clamps one axis, while Shift scales around the opposite side', () => {
  const size = { width: 120, height: 60 };
  expect(resized(size, 12, 100, 1, 0.5, limit)).toEqual({ width: 132, height: 60 });
  expect(resized(size, 80, -12, 0.5, 0, limit)).toEqual({ width: 120, height: 72 });
  expect(resized(size, -120, 5, 0, 0.5, limit, true)).toEqual({ width: 240, height: 120 });
  expect(resized(size, 500, 250, 1, 1, limit)).toEqual({ width: 468, height: 234 });
  expect(resized({ width: 4, height: 2 }, -2, -1, 1, 1, limit)).toEqual({ width: 4, height: 2 });
});
