import type { Doc } from '@usual-office/core';
import { expect, test } from 'vitest';

import { documentMarkdown, documentText } from './exportText.ts';

const doc = {
  page: { width: 612, height: 792, margins: { top: 72, left: 72, bottom: 72, right: 72 } },
  blocks: [
    { kind: 'paragraph', id: 'h', style: 'Heading 2', runs: [{ text: 'Plan' }] },
    {
      kind: 'paragraph',
      id: 'p',
      style: 'Normal',
      runs: [
        { text: 'Read ' },
        { text: 'this ', bold: true },
        { text: 'now', italic: true, link: 'https://example.org' },
        { text: ' gone', deleted: { id: 's', author: 'A', at: 0 } },
        { text: ' *x*' },
      ],
    },
    {
      kind: 'paragraph',
      id: 'l1',
      style: 'Normal',
      list: { kind: 'bullet', level: 0 },
      label: '•',
      runs: [{ text: 'One' }],
    },
    {
      kind: 'paragraph',
      id: 'l2',
      style: 'Normal',
      list: { kind: 'number', level: 1 },
      label: '1.',
      runs: [{ text: 'Two' }],
    },
    { kind: 'paragraph', id: 'n', style: 'Normal', runs: [{ text: '1. not a list' }] },
    {
      kind: 'table',
      id: 't',
      columns: [100, 100],
      rows: [
        {
          id: 'r1',
          cells: [
            { id: 'a', paragraphs: [{ id: 'a1', style: 'Normal', runs: [{ text: 'A|B' }] }] },
            { id: 'b', paragraphs: [{ id: 'b1', style: 'Normal', runs: [{ text: 'C' }] }] },
          ],
        },
        {
          id: 'r2',
          cells: [
            {
              id: 'c',
              span: 2,
              paragraphs: [{ id: 'c1', style: 'Normal', runs: [{ text: 'Wide' }] }],
            },
          ],
        },
      ],
    },
  ],
} as unknown as Doc;

test('Markdown keeps headings, marks, links, lists and tables, without deleted suggestions', () => {
  expect(documentMarkdown(doc)).toBe(
    [
      '## Plan',
      '',
      'Read **this** [*now*](https://example.org) \\*x\\*',
      '',
      '- One',
      '   1. Two',
      '',
      '1\\. not a list',
      '',
      '| A\\|B | C |',
      '| --- | --- |',
      '| Wide |  |',
      '',
    ].join('\n'),
  );
});

test('plain text is a line a paragraph, with list labels and tabs between cells', () => {
  expect(documentText(doc)).toBe(
    [
      'Plan',
      'Read this now *x*',
      '•\tOne',
      '1.\tTwo',
      '1. not a list',
      'A|B\tC',
      'Wide\t',
      '',
    ].join('\r\n'),
  );
});
