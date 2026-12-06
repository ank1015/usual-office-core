import { describe, expect, it } from 'vitest';
import { CANVAS_MOD_CHORDS, chordOf, isAppChord } from './keys.ts';

describe('frame key chords', () => {
  it('reads Option chords by the physical key', () => {
    // Option+L types "¬" on a Mac.
    expect(chordOf('¬', 'KeyL', false, true)).toBe('alt+l');
    expect(CANVAS_MOD_CHORDS.has(chordOf('¬', 'KeyL', false, true))).toBe(true);
    expect(chordOf('&', 'Digit7', true, false)).toBe('shift+7');
    expect(chordOf('[', 'BracketLeft', false, false)).toBe('[');
  });

  it('leaves the design its clipboard', () => {
    expect(CANVAS_MOD_CHORDS.has('c')).toBe(false);
    expect(CANVAS_MOD_CHORDS.has('x')).toBe(false);
    expect(CANVAS_MOD_CHORDS.has('v')).toBe(false);
  });

  it('knows the app chords', () => {
    expect(isAppChord('1', 'Digit1', true, false, false)).toBe(true);
    expect(isAppChord(',', 'Comma', true, false, false)).toBe(true);
    expect(isAppChord('n', 'KeyN', true, false, false)).toBe(true);
    expect(isAppChord('d', 'KeyD', true, false, false)).toBe(false);
    expect(isAppChord('1', 'Digit1', false, false, false)).toBe(false);
  });
});
