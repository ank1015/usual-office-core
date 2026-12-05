import { engineVersion, type Op, Workbook } from '@usual-office/core';
import { assert, expect, test } from 'vitest';

import { backspace, deleteForward } from '../edits.ts';
import { caretAt, DocIndex, marksAt, stylesByName, textOf } from '../model.ts';
import { editPicture, insertPictures, pictureAt, pictureSelection, resized } from './edits.ts';
import type { Picture } from './files.ts';

const sheet = 'doc';
const limit = { width: 468, height: 648 };
const place = { paragraph: 'p1', at: 1 };
const picture: Picture = {
  kind: 'picture',
  format: 'gif',
  bytes: 'R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7',
  width: 936,
  height: 360,
};

function addDoc(book: Workbook) {
  book.apply({ type: 'addTab', id: sheet, kind: 'doc', name: 'Pictures' });
  book.apply({ type: 'insertText', sheet, paragraph: place.paragraph, at: 0, text: 'AB' });
}

function envelope(book: Workbook, ops: Op[], count: number): Op[] {
  return book.applyEnvelope({
    id: `picture-${count}`,
    device: 'device',
    count,
    time: { unixMs: 1_800_000_000_000, utcOffsetMinutes: 0 },
    author: { id: 'author', name: 'Author' },
    engine: engineVersion(),
    ops,
  }).reverse;
}

test('several pictures replace a selection in one change and each occupies one place', () => {
  using book = Workbook.create();
  addDoc(book);
  const styles = stylesByName(book.docStyles());
  const index = () => new DocIndex(book.doc(sheet));
  const first = () => {
    const paragraph = index().paragraph(place.paragraph);
    assert(paragraph);
    return paragraph;
  };
  const before = book.toJson();
  const insert = insertPictures(index(), sheet, pictureSelection(place), styles, [
    picture,
    picture,
  ]);
  assert(insert);
  expect(insert.selection).toEqual(caretAt({ ...place, at: 3 }));
  const reverse = envelope(book, insert.ops, 1);
  expect(textOf(first())).toBe('A\uFFFC\uFFFC');
  expect(pictureAt(first(), 1)).toMatchObject({ width: 468, height: 180 });
  expect(marksAt(first(), 3)).toEqual({});
  expect(backspace(index(), sheet, insert.selection)?.ops).toEqual([
    { type: 'deleteText', sheet, paragraph: place.paragraph, from: 2, to: 3 },
  ]);
  expect(deleteForward(index(), sheet, caretAt(place))?.ops).toEqual([
    { type: 'deleteText', sheet, paragraph: place.paragraph, from: 1, to: 2 },
  ]);
  envelope(book, reverse, 2);
  expect(book.toJson()).toBe(before);
});

test('resizing and alt text edits undo independently and leave adjacent text alone', () => {
  using book = Workbook.create();
  addDoc(book);
  const styles = stylesByName(book.docStyles());
  const index = () => new DocIndex(book.doc(sheet));
  const first = () => {
    const paragraph = index().paragraph(place.paragraph);
    assert(paragraph);
    return paragraph;
  };
  const insert = insertPictures(index(), sheet, caretAt(place), styles, [picture]);
  assert(insert);
  envelope(book, insert.ops, 1);

  const resize = editPicture(index(), sheet, place, styles, {
    size: resized({ width: 468, height: 180 }, -234, -90, 1, 1, limit),
  });
  const alt = editPicture(index(), sheet, place, styles, { alt: 'A pixel' });
  const resizeOp = resize?.ops[0];
  assert(resize && resizeOp && alt);
  const concurrentAlt = alt.ops.flatMap((op) => book.transform(op, resizeOp));
  envelope(book, resize.ops, 2);
  const undoAlt = envelope(book, concurrentAlt, 3);
  expect(textOf(first())).toBe('A\uFFFCB');
  expect(pictureAt(first(), 1)).toMatchObject({ width: 234, height: 90, alt: 'A pixel' });
  envelope(book, undoAlt, 4);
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
