import { test, expect } from 'vitest';
import { nextCharacter, previousCharacter, OBJECT_CHARACTER } from './model.ts';
test('an object is one character even beside a combining mark or an emoji', () => {
  const text = `🐱${OBJECT_CHARACTER}\u0301`;
  expect(nextCharacter(text, 0)).toBe(2);
  expect(nextCharacter(text, 2)).toBe(3);
  expect(nextCharacter(text, 3)).toBe(4);
  expect(previousCharacter(text, 4)).toBe(3);
  expect(previousCharacter(text, 3)).toBe(2);
  expect(previousCharacter(text, 2)).toBe(0);
});

test('[DOCS-PAGE-003] adjacent paragraph spacing uses the larger value', async () => {
  const { DocIndex, paragraphEdges, shownParagraph, styleOf, stylesByName } =
    await import('./model.ts');
  const body = new DocIndex({
    page: { width: 612, height: 792, margins: { top: 72, right: 72, bottom: 72, left: 72 } },
    blocks: [
      { kind: 'paragraph', id: 'a', style: 'Normal', spaceAfter: 12 },
      { kind: 'paragraph', id: 'b', style: 'Normal', spaceBefore: 18 },
    ],
  });
  const styles = stylesByName([]);
  const p = body.paragraphs[1];
  if (!p) throw new Error('missing test paragraph');
  expect(paragraphEdges(p, shownParagraph(styleOf(styles, p), p), body).before).toBe(6);
});
