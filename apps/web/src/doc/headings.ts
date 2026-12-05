import { type DocIndex, textOf } from './model.ts';

const LEVELS = new Map([
  ['Heading 1', 1],
  ['Heading 2', 2],
  ['Heading 3', 3],
]);

export function documentHeadings(index: DocIndex | undefined) {
  return (index?.paragraphs ?? []).flatMap((paragraph) => {
    const level = LEVELS.get(paragraph.style ?? '');
    if (level === undefined) return [];
    return [{ paragraph: paragraph.id, level, text: textOf(paragraph) || 'Untitled heading' }];
  });
}
