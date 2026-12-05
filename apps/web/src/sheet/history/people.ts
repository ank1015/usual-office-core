// Who made a change, as Show Changes and Version History show them: a round badge of initials
// (Changes) or a small square (Version History), in a colour that is the same for the same
// person everywhere, and their name. An account's name is its email address; a guest's, the name
// they gave; an agent's, "Claude (for sam@example.com)" (decision 0014).

import type { Author } from '@usual-office/core';

import { initialsOf } from '../../account/initials.ts';

/**
 * Office's colours for people's initials. Not Excel's green, which is this person's own
 * selection, nor its orange, too near Claude's (`CLAUDE_COLOR`): the others' cursors must not be
 * taken for either.
 */
const COLORS = ['#c4314b', '#0f6cbd', '#8764b8', '#038387', '#4f6bed'];

/** The colour of a person's badge, picked by who they are (not their name, which may change). */
export function colorOf(author: Author): string {
  let hash = 0;
  for (const c of author.id) hash = (hash * 31 + (c.codePointAt(0) ?? 0)) >>> 0;
  return COLORS[hash % COLORS.length] ?? '#0f6cbd';
}

/** Up to two letters: an address's as the account's circle has them, else the name's words'. */
export function initialsOfAuthor(author: Author): string {
  const name = author.name.trim();
  if (/^\S+@\S+$/.test(name)) return initialsOf(name);
  // "Claude (for sam@example.com)" is Claude's.
  const words = name
    .replace(/\(.*\)/g, '')
    .split(/\s+/)
    .filter((word) => /\p{L}|\p{N}/u.test(word));
  const letters = (words.length > 1 ? [words[0], words.at(-1)] : [words[0]]).map(
    (word) => [...(word ?? '')].find((char) => /\p{L}|\p{N}/u.test(char)) ?? '',
  );
  return letters.join('').toLocaleUpperCase() || '?';
}

/** An agent acting for a person, by an OAuth connection or an agent link (decision 0014). */
export function isAgent(author: Author): boolean {
  return author.id.startsWith('agent:') || author.id.startsWith('link:');
}

/**
 * The name a card shows: an agent's without whom it acts for ("Claude", not "Claude (for
 * sam@example.com)"), which its full credit says on hover.
 */
export function shortNameOf(author: Author): string {
  return isAgent(author) ? author.name.replace(/\s*\(for .*\)$/, '') || author.name : author.name;
}

/** Each person once, in the order first met. */
export function uniqueAuthors(authors: Iterable<Author>): Author[] {
  const seen = new Map<string, Author>();
  for (const author of authors) if (!seen.has(author.id)) seen.set(author.id, author);
  return [...seen.values()];
}
