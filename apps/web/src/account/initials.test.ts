import { expect, test } from 'vitest';

import { initialsOf } from './initials.ts';

test.each([
  ['sam.lee@example.com', 'SL'],
  ['sam@example.com', 'S'],
  ['kim_park-jones@example.com', 'KP'],
  ['sam+office@example.com', 'SO'],
  ['élodie.durand@example.fr', 'ÉD'],
  ['42@example.com', '4'],
  ['.sam.@example.com', 'S'],
  ['_@example.com', '?'],
])('%s is %s', (email, initials) => {
  expect(initialsOf(email)).toBe(initials);
});
