import { createContext } from 'react';
import type { CSSProperties } from 'react';
import type { Marks } from '@usual-office/core';
import { colorOf } from '../../sheet/history/people.ts';
import { peerColor, shortName } from '../../sheet/presence/presence.tsx';
import type { PeerStore, Present } from '../../sync/peers.ts';
import type { DocView } from '../docState.ts';

function fallback(name: string) {
  return { name, color: colorOf({ id: name, name }) };
}
export function reviewPeople(peers: Present[], self: PeerStore['self']) {
  const people = new Map<string, ReturnType<typeof fallback>>();
  for (const { author, brand } of [
    ...peers,
    ...(self ? [{ author: self, brand: undefined }] : []),
  ]) {
    const look = { name: shortName(author), color: peerColor(author, brand) };
    people.set(author.name, look);
    people.set(author.id, look);
    people.set(look.name, look);
  }
  return (author: string) => people.get(author) ?? fallback(author);
}
export const ReviewAppearance = createContext({
  markup: 'All Markup' as DocView['markup'],
  person: fallback,
});
export function revisionStyle(
  css: CSSProperties,
  marks: Marks,
  markup: DocView['markup'],
  person: typeof fallback,
) {
  const mark = marks.deleted ?? marks.inserted;
  if (!mark) return;
  if (markup === 'All Markup') {
    css.color = person(mark.author).color;
    css.textDecorationLine = [
      ...new Set([
        ...(css.textDecorationLine ?? '').split(' ').filter(Boolean),
        marks.deleted ? 'line-through' : 'underline',
      ]),
    ].join(' ');
  } else if (marks.deleted) css.display = 'none';
}
