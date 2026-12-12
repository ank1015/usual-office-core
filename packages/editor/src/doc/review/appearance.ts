import { createContext } from 'react';
import type { CSSProperties } from 'react';
import type { Marks } from '@usual-office/core/docs';
import type { DocView } from '../docState.ts';

const COLORS = ['#c4314b', '#0f6cbd', '#8764b8', '#038387', '#4f6bed'];
export function person(name: string) {
  let hash = 0;
  for (const c of name) hash = (hash * 31 + (c.codePointAt(0) ?? 0)) >>> 0;
  return { name, color: COLORS[hash % COLORS.length] ?? '#0f6cbd' };
}
export const ReviewAppearance = createContext({
  markup: 'All Markup' as DocView['markup'],
  textMarkup: 'All Markup' as DocView['markup'],
  person,
});
export function revisionStyle(
  css: CSSProperties,
  marks: Marks,
  markup: DocView['markup'],
  lookup: (name: string) => { name: string; color: string },
) {
  const mark = marks.deleted ?? marks.inserted;
  if (!mark) return;
  if (markup === 'All Markup') {
    css.color = lookup(mark.author).color;
    css.textDecorationLine = [
      ...new Set([
        ...(css.textDecorationLine ?? '').split(' ').filter(Boolean),
        marks.deleted ? 'line-through' : 'underline',
      ]),
    ].join(' ');
  } else if (markup === 'Original' ? marks.inserted : marks.deleted) css.display = 'none';
}
