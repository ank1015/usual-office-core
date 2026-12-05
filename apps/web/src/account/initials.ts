// The letters in the account's circle, as Excel shows a person's initials. An account has only
// its email address, so they come from the part before the @.

/** Up to two letters for the account's circle, from its address: sam.lee@… is SL. */
export function initialsOf(email: string): string {
  const name = email.split('@')[0] ?? '';
  const words = name.split(/[._\-+]+/).filter((word) => /\p{L}|\p{N}/u.test(word));
  const letters = (words.length > 1 ? [words[0], words[1]] : [words[0] ?? name]).map(
    (word) => [...(word ?? '')].find((char) => /\p{L}|\p{N}/u.test(char)) ?? '',
  );
  return letters.join('').toUpperCase() || '?';
}
