import { expect, test } from 'vitest';

import { fontFamily, piecesOf } from './Piece.tsx';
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
