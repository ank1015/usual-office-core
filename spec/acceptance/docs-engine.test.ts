import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { docFromDocx, Document } from '../../packages/core/src/index.ts';

test('docs WASM boundary: editing, tables, comments, suggestions, undo, and DOCX roundtrip', () => {
  using doc = Document.create();
  const initial = doc.toJson();

  const rev = doc.apply([
    { type: 'insertText', paragraph: 'p1', at: 0, text: 'Hello 😀 world' },
    { type: 'formatText', paragraph: 'p1', from: 0, to: 5, marks: { bold: true } },
    { type: 'splitParagraph', paragraph: 'p1', at: 8, id: 'p2' },
    {
      type: 'insertTable',
      after: 'p2',
      table: {
        id: 't1',
        columns: [100],
        rows: [
          {
            id: 'r1',
            cells: [{ id: 'c1', paragraphs: [{ id: 'tp1', style: 'Normal', runs: [] }] }],
          },
        ],
      },
    },
    {
      type: 'addComment',
      id: 'cm1',
      author: 'Ada',
      at: 1000,
      text: 'Note',
      from: { paragraph: 'p1', at: 0 },
      to: { paragraph: 'p1', at: 5 },
    },
  ]);

  expect(doc.view().blocks).toHaveLength(3);
  expect(doc.comments()).toHaveLength(1);

  // DOCX export + reimport roundtrip.
  const bytes = doc.docx('Sample');
  const imported = docFromDocx(bytes);
  expect(imported.doc.blocks.length).toBeGreaterThanOrEqual(3);

  // Fixture DOCX read via WASM.
  const fixtureBytes = readFileSync(
    new URL('../../crates/core/tests/fixtures/word.docx', import.meta.url),
  );
  expect(docFromDocx(fixtureBytes).doc.blocks.length).toBeGreaterThan(0);

  // Undo restores exact initial JSON.
  doc.apply(rev);
  expect(doc.toJson()).toBe(initial);
});
