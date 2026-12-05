import { Workbook } from '@usual-office/core/node';
import { expect, test } from 'vitest';

import { marksAt, nextCharacter, OBJECT_CHARACTER, previousCharacter } from '../model.ts';
import { cellLayoutKey, cellSource, readCellValues } from './cellValues.ts';

test('a field reads the engine display and invalidates layout when its value changes', () => {
  using book = Workbook.create();
  book.apply({ type: 'renameSheet', sheet: 'sheet-1', name: "Q1's Data" });
  book.apply({ type: 'addTab', id: 'doc', name: 'Memo', kind: 'doc' });
  const ref = "'Q1''s Data'!$A$1";
  book.apply({
    type: 'insertText',
    sheet: 'doc',
    paragraph: 'p1',
    at: 0,
    text: OBJECT_CHARACTER,
    marks: { object: { kind: 'cell', ref }, bold: true },
  });
  book.apply({ type: 'setCell', sheet: 'sheet-1', row: 0, col: 0, input: '=1+2' });
  const paragraph = book.doc('doc').blocks[0];
  if (paragraph?.kind !== 'paragraph') throw new Error('Missing paragraph');
  expect(cellSource(ref, book.sheets())?.id).toBe('sheet-1');
  expect(marksAt(paragraph, 1)).toEqual({ bold: true });
  const initial = readCellValues(book, 'doc', [paragraph]);
  expect(initial.get(ref)).toBe('3');
  book.apply({ type: 'setCell', sheet: 'sheet-1', row: 0, col: 0, input: 'Longer text' });
  const updated = readCellValues(book, 'doc', [paragraph]);
  expect(updated.get(ref)).toBe('Longer text');
  expect(cellLayoutKey(paragraph, initial)).not.toBe(cellLayoutKey(paragraph, updated));
  book.apply({ type: 'renameSheet', sheet: 'sheet-1', name: 'Other' });
  expect(readCellValues(book, 'doc', [paragraph]).get(ref)).toBe('#REF!');
});

test('an object is one character even beside a combining mark or an emoji', () => {
  const text = `🐱${OBJECT_CHARACTER}\u0301`;
  expect(nextCharacter(text, 0)).toBe(2);
  expect(nextCharacter(text, 2)).toBe(3);
  expect(nextCharacter(text, 3)).toBe(4);
  expect(previousCharacter(text, 4)).toBe(3);
  expect(previousCharacter(text, 3)).toBe(2);
  expect(previousCharacter(text, 2)).toBe(0);
});
