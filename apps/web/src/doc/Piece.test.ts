import { expect, test } from 'vitest';

import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ParagraphPieces } from './parts/ParagraphPieces.tsx';
import { LETTER } from './pages.ts';
import { FormattingMarks, fontFamily, piecesOf } from './Piece.tsx';
import { documentFragment, fragmentHtml } from './clipboard.ts';

test('font names survive CSS strings and the quoted HTML style attribute', () => {
  const font = `O'Brien "A&B"\\Face`;
  const paragraphs = [{ id: 'p', style: 'Normal', runs: [{ text: 'x', font }] }];
  const html = fragmentHtml(paragraphs, new Map());
  expect(html).toContain(`font-family:&quot;O'Brien \\&quot;A&amp;B\\&quot;\\\\Face&quot;`);
  expect(fontFamily(font)).toBe(`"O'Brien \\"A&B\\"\\\\Face", sans-serif`);
  expect(documentFragment(html)).toEqual(paragraphs);
});

test('a cached page break cannot slice between the halves of an emoji after deletion', () => {
  const breaks = new Map([
    [
      'a',
      [
        { from: 0, page: 0, margin: 0 },
        { from: 5, page: 1, margin: 20 },
      ],
    ],
  ]);
  const text = 'BCDE😀F';
  const paragraph = { id: 'a', style: 'Normal', runs: [{ text }] };
  const previous = { ...paragraph, runs: [{ text: 'ABCDE😀F' }] };
  const pieces = piecesOf(
    paragraph,
    { pieces: breaks, pages: 2, splitParagraphs: new Map([['a', JSON.stringify(previous)]]) },
    JSON.stringify(paragraph),
  );
  expect(pieces.every((piece) => text.slice(piece.from, piece.to).isWellFormed())).toBe(true);
});

test.each([
  [{ sectionEnd: LETTER, sectionBreakAfter: true }, 'Next Page'],
  [{ sectionBreakAfter: true }, 'Continuous'],
] as const)(
  '[DOCS-PARA-104] a section ending %j has one %s marker and is hidden in print',
  (ending, name) => {
    const paragraph = {
      id: 'end',
      style: 'Normal',
      ...ending,
      runs: [{ text: 'Last line' }],
    };
    const render = (show: boolean, print = false) =>
      renderToStaticMarkup(
        createElement(
          FormattingMarks.Provider,
          { value: show },
          createElement(ParagraphPieces, {
            paragraph,
            styles: new Map(),
            ...(print && { printPage: 0 }),
          }),
        ),
      );
    expect(render(true)).toContain('aria-label="Section Break (' + name + ')"');
    expect(render(true).match(/role="separator"/g)).toHaveLength(1);
    expect(render(false)).not.toContain('role="separator"');
    expect(render(true, true)).not.toContain('role="separator"');
  },
);

test('[DOCS-FONT-009] Word fonts use compatible faces in document pieces', () => {
  for (const [word, replacement] of [
    ['Cambria', 'Caladea'],
    ['Georgia', 'Gelasio'],
    ['Times New Roman', 'Tinos'],
    ['Courier New', 'Cousine'],
    ['Arial', 'Arimo'],
  ] as const) {
    expect(fontFamily(word)).toContain(replacement);
  }
});
