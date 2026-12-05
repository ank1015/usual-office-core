import { afterEach, expect, test, vi } from 'vitest';
import { chordOf, displayChord, matchShortcut, shortcuts } from './shortcuts.ts';

function keyboard(chord: string): KeyboardEvent {
  const parts = chord.split('+'),
    last = parts.at(-1) ?? '';
  const code = /^[A-Z]$/.test(last)
    ? 'Key' + last
    : /^[0-9]$/.test(last)
      ? 'Digit' + last
      : last === 'Alt'
        ? 'AltLeft'
        : last;
  return {
    code,
    key: 'unrelated layout character',
    metaKey: parts.includes('Meta'),
    ctrlKey: parts.includes('Ctrl'),
    altKey: parts.includes('Alt'),
    shiftKey: parts.includes('Shift'),
  } as KeyboardEvent;
}
afterEach(() => vi.unstubAllGlobals());
for (const mac of [true, false]) {
  const platform = mac ? 'MacIntel' : 'Win32';
  for (const entry of shortcuts) {
    test(`[DOCS-KEY-016] ${platform} ${entry.label} resolves every advertised chord in its scope`, () => {
      vi.stubGlobal('navigator', { platform });
      for (const chord of chordOf(entry, mac).split(' ').filter(Boolean)) {
        expect(matchShortcut(keyboard(chord), entry.scope)?.id, chord).toBe(entry.id);
        expect(displayChord(chord)).toBeTruthy();
      }
    });
  }
  test(`[DOCS-KEY-015] ${platform} leaves browser reservations untouched`, () => {
    vi.stubGlobal('navigator', { platform });
    for (const key of mac ? ['N', 'T', 'W', 'Q', ...'123456789'] : ['N', 'T', 'W']) {
      for (const scope of ['global', 'document', 'table', 'picture'] as const)
        expect(matchShortcut(keyboard((mac ? 'Meta' : 'Ctrl') + '+' + key), scope)).toBeUndefined();
    }
  });
}
