import { expect, test } from 'vitest';
import { DocIndex } from '../model.ts';
import { accessibilityIssues } from './accessibility.ts';

test('[DOCS-ACCESS-001] find seven issue types across body, cells and other stories', () => {
  const doc = new DocIndex({
    page: { width: 612, height: 792, margins: { left: 72, right: 72, top: 72, bottom: 72 } },
    blocks: [
      { kind: 'paragraph', id: 'one', style: 'Heading 1' },
      { kind: 'paragraph', id: 'three', style: 'Heading 3', runs: [{ text: 'Heading' }] },
      {
        kind: 'table',
        id: 't',
        columns: [50, 50],
        rows: [
          {
            id: 'r',
            cells: [
              {
                id: 'c',
                span: 2,
                paragraphs: [
                  {
                    id: 'p',
                    style: 'Normal',
                    runs: [
                      { text: 'click ', link: 'https://example.org' },
                      { text: 'here', link: 'https://example.org', bold: true },
                    ],
                  },
                ],
              },
            ],
          },
        ],
      },
      {
        kind: 'paragraph',
        id: 'art',
        style: 'Normal',
        runs: [
          { text: '\uFFFC', object: { kind: 'shape', preset: 'rect', width: 10, height: 10 } },
        ],
      },
    ],
    footer: [
      {
        id: 'foot',
        style: 'Normal',
        runs: [
          { text: 'pale', color: '#dddddd' },
          { text: 'large', color: '#767676', size: 18 },
        ],
      },
    ],
  });
  const issues = accessibilityIssues(doc, new Map());
  expect(issues.map((i) => i.title).toSorted()).toEqual(
    [
      'Empty heading',
      'Skipped heading level',
      'Table without a header row',
      'Merged cells',
      'Missing alt text',
      'Unclear link text',
      'Low-contrast text',
    ].toSorted(),
  );
  expect(issues.find((i) => i.title === 'Unclear link text')?.selection.focus.at).toBe(10);
  expect(issues.find((i) => i.title === 'Missing alt text')?.actions[1]?.ops('')[0]).toMatchObject({
    type: 'formatText',
    marks: { drawing: { decorative: true } },
  });
});
