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
