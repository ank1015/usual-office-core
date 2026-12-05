// Documents as Markdown (AGENTS-DOCS-003): what Markdown writes, and a document read back as it.

import type { Paragraph } from '@usual-office/core';
import { describe, expect, test } from 'vitest';

import { docMarkdown, inlineMarkdown, inlineOf, markdownBlocks } from '../src/markdown.ts';
import { bookOf, metaOf, scriptWorld } from './harness.ts';

const withIds = (blocks: ReturnType<typeof markdownBlocks>): Paragraph[] =>
  blocks.flatMap((b, i) => (b.kind === 'table' || b.kind === 'toc' ? [] : [{ id: `p${i}`, ...b }]));

describe('[AGENTS-DOCS-003] Markdown', () => {
  test('headings, paragraphs, quotes and lists, nested by indent', () => {
    expect(
      markdownBlocks(`# One
###### Six ######

A paragraph
over two lines.

> A quote
> goes on

- a
  - b
    + c
* d

1. first
2) second
   1. inner`),
    ).toEqual([
      { style: 'Heading 1', runs: [{ text: 'One' }] },
      { style: 'Heading 6', runs: [{ text: 'Six' }] },
      { style: 'Normal', runs: [{ text: 'A paragraph over two lines.' }] },
      { style: 'Quote', runs: [{ text: 'A quote goes on' }] },
      { style: 'Normal', runs: [{ text: 'a' }], list: { kind: 'bullet', level: 0 } },
      { style: 'Normal', runs: [{ text: 'b' }], list: { kind: 'bullet', level: 1 } },
      { style: 'Normal', runs: [{ text: 'c' }], list: { kind: 'bullet', level: 2 } },
      { style: 'Normal', runs: [{ text: 'd' }], list: { kind: 'bullet', level: 0 } },
      { style: 'Normal', runs: [{ text: 'first' }], list: { kind: 'number', level: 0 } },
      {
        style: 'Normal',
        runs: [{ text: 'second' }],
        list: { kind: 'number', level: 0, format: '1)' },
      },
      { style: 'Normal', runs: [{ text: 'inner' }], list: { kind: 'number', level: 1 } },
    ]);
  });

  test('bold, italic, strike, underline and code; a link has its URL; a picture and a rule are left out', () => {
    expect(
      inlineOf(
        '**b** *i* _j_ ~~s~~ <u>u</u> `c` [link](https://example.com) ![logo](a.png)x ***bi***',
      ),
    ).toEqual([
      { text: 'b', bold: true },
      { text: ' ' },
      { text: 'i', italic: true },
      { text: ' ' },
      { text: 'j', italic: true },
      { text: ' ' },
      { text: 's', strike: true },
      { text: ' ' },
      { text: 'u', underline: true },
      { text: ' ' },
      { text: 'c', font: 'Consolas' },
      { text: ' ' },
      { text: 'link', link: 'https://example.com' },
      { text: ' x ' },
      { text: 'bi', bold: true, italic: true },
    ]);
    expect(markdownBlocks('Above\n\n---\n\n***\n\nBelow')).toEqual([
      { style: 'Normal', runs: [{ text: 'Above' }] },
      { style: 'Normal', runs: [{ text: 'Below' }] },
    ]);
  });

  test('a hard line break is a space; escapes are their characters; snake_case is text', () => {
    expect(markdownBlocks('One\\\ntwo  \nthree<br>four')).toEqual([
      { style: 'Normal', runs: [{ text: 'One two three four' }] },
    ]);
    expect(inlineOf('\\*not\\* \\# 5 * 3 snake_case_name')).toEqual([
      { text: '*not* # 5 * 3 snake_case_name' },
    ]);
    expect(markdownBlocks('\\# Not a heading\n\n\\- not a list')).toEqual([
      { style: 'Normal', runs: [{ text: '# Not a heading' }] },
      { style: 'Normal', runs: [{ text: '- not a list' }] },
    ]);
  });

  test('a fenced code block is a paragraph a line, No Spacing, in Consolas', () => {
    expect(markdownBlocks('```js\nconst a = 1;\n\nreturn a;\n```')).toEqual([
      { style: 'No Spacing', runs: [{ text: 'const a = 1;', font: 'Consolas' }] },
      { style: 'No Spacing', runs: [] },
      { style: 'No Spacing', runs: [{ text: 'return a;', font: 'Consolas' }] },
    ]);
  });

  test('code spans at the start of a paragraph do not open fenced blocks', () => {
    const blocks = [
      { style: 'Normal', runs: [{ text: '``code', font: 'Consolas' }] },
      { style: 'Normal', runs: [{ text: 'Next paragraph.' }] },
    ];
    expect(markdownBlocks(docMarkdown(withIds(blocks)))).toEqual(blocks);
  });

  test('read back as Markdown, a document is what was written', () => {
    const written = `# Plan for 2027

A **bold** start, *italic* and ~~gone~~, <u>under</u>, \`code\`, **bold *and italic***.

> A quote, with *style*.

- one
- two
  - nested
1. first
2. second
   1) sub

## Notes # 1

Text with \\*stars\\*, snake_case, a \\[bracket] and 2 < 3, <u>u</u> as \\<u>.

2020\\. A year that starts a line.`;
    const blocks = markdownBlocks(written);
    expect(docMarkdown(withIds(blocks))).toBe(written);
    expect(markdownBlocks(docMarkdown(withIds(blocks)))).toEqual(blocks);
  });

  test('marks next to each other round-trip; spaces at their ends are written outside them', () => {
    expect(inlineMarkdown([{ text: 'a ', bold: true }, { text: 'b' }])).toBe('**a** b');
    const cases = [
      [
        { text: 'bold ', bold: true },
        { text: 'both', bold: true, italic: true },
        { text: ' after' },
      ],
      [
        { text: 'x', italic: true },
        { text: 'y', bold: true },
        { text: 'z', strike: true },
      ],
      [{ text: 'a`b', font: 'Consolas' }, { text: ' and ' }, { text: '*', underline: true }],
    ];
    for (const runs of cases) expect(inlineOf(inlineMarkdown(runs))).toEqual(runs);
  });

  test('reads and writes adjacent bold and italic spans', () => {
    const cases = [
      {
        markdown: '***a***b***c***',
        runs: [
          { text: 'a', bold: true, italic: true },
          { text: 'b' },
          { text: 'c', bold: true, italic: true },
        ],
      },
      {
        markdown: '**a**b**c**',
        runs: [{ text: 'a', bold: true }, { text: 'b' }, { text: 'c', bold: true }],
      },
      {
        markdown: '*a*b*c*',
        runs: [{ text: 'a', italic: true }, { text: 'b' }, { text: 'c', italic: true }],
      },
      {
        markdown: '***a***b**c**',
        runs: [{ text: 'a', bold: true, italic: true }, { text: 'b' }, { text: 'c', bold: true }],
      },
      {
        markdown: '**a***b*',
        runs: [
          { text: 'a', bold: true },
          { text: 'b', italic: true },
        ],
      },
      {
        markdown: '*a***b**',
        runs: [
          { text: 'a', italic: true },
          { text: 'b', bold: true },
        ],
      },
      {
        markdown: '*a**b**c*',
        runs: [
          { text: 'a', italic: true },
          { text: 'b', bold: true, italic: true },
          { text: 'c', italic: true },
        ],
      },
    ];
    for (const { markdown, runs } of cases) {
      expect(inlineOf(markdown), markdown).toEqual(runs);
      expect(inlineOf(inlineMarkdown(runs)), markdown).toEqual(runs);
    }
  });

  test('export disambiguates touching emphasis spans and emphasized punctuation', () => {
    const cases = [
      [
        { text: 'a', bold: true, italic: true },
        { text: 'b', bold: true },
        { text: 'c', bold: true, italic: true },
      ],
      [
        { text: 'a', bold: true },
        { text: 'b', italic: true },
        { text: 'c', bold: true, italic: true },
        { text: 'd', italic: true },
      ],
      [{ text: 'a', bold: true }, { text: 'b', bold: true, underline: true }, { text: 'c' }],
      [{ text: 'a' }, { text: '!', bold: true }, { text: 'b' }],
      [{ text: 'a' }, { text: 'code', italic: true, font: 'Consolas' }, { text: 'b' }],
      [{ text: 'literal<!---->text' }],
    ];
    for (const runs of cases) {
      const markdown = inlineMarkdown(runs);
      expect(inlineOf(markdown), markdown).toEqual(runs);
    }
  });

  test('Title, Subtitle and No Spacing are written as plain paragraphs; empty ones are left out', () => {
    expect(
      docMarkdown([
        { id: 'a', style: 'Title', runs: [{ text: 'Report' }] },
        { id: 'b', style: 'Subtitle', runs: [{ text: 'Q3' }] },
        { id: 'c', style: 'Normal', runs: [] },
        { id: 'd', style: 'No Spacing', runs: [{ text: 'Tight' }], align: 'center' },
      ]),
    ).toBe('Report\n\nQ3\n\nTight');
  });

  test('in a script, a document made from Markdown reads back as it', async () => {
    const book = bookOf({ Data: [] });
    const { run } = scriptWorld([{ meta: metaOf('b', 'B'), book }]);
    const markdown = '# Title\n\n- **one**\n- two\n\n> Said.';
    expect(
      await run(`const wb = await workbooks.open('b');
        return wb.addDoc('Memo', { markdown: ${JSON.stringify(markdown)} }).markdown;`),
    ).toBe(markdown);
  });
});

test('pipe tables pad short rows, trim extra cells, and keep pipes, code and cell paragraphs', () => {
  const md = [
    'Name | Value',
    ':--- | ---:',
    'A \\| B | `x\\|y<br>`',
    'Short',
    '| Two<br>lines | **Marked** | ignored |',
    '',
    'After the table',
  ].join('\n');
  expect(markdownBlocks(md)).toEqual([
    {
      kind: 'table',
      align: ['left', 'right'],
      rows: [
        [[[{ text: 'Name' }]], [[{ text: 'Value' }]]],
        [[[{ text: 'A | B' }]], [[{ text: 'x|y<br>', font: 'Consolas' }]]],
        [[[{ text: 'Short' }]], [[]]],
        [[[{ text: 'Two' }], [{ text: 'lines' }]], [[{ text: 'Marked', bold: true }]]],
      ],
    },
    { style: 'Normal', runs: [{ text: 'After the table' }] },
  ]);
});

test('linked text round trips mixed marks, brackets and code', () => {
  const link = 'https://example.com/a(b)';
  const runs = [
    { text: '[One] ', link, bold: true },
    { text: '[two', link, font: 'Consolas' },
    { text: ' unlinked' },
  ];
  const canonical = [{ text: '[One]', link, bold: true }, { text: ' ', link }, ...runs.slice(1)];
  expect(inlineOf(inlineMarkdown(runs))).toEqual(canonical);
});
