// The Cmd chords (Ctrl outside macOS) the canvas takes from the browser while the keyboard is in a
// frame (CANVAS-EDIT-007, CANVAS-STAGE-033). Written `[alt+][shift+]<key>`, the key being the
// physical key's letter or digit, else the key value in lower case.

export const CANVAS_MOD_CHORDS: ReadonlySet<string> = new Set([
  'z',
  'shift+z',
  'y',
  'shift+v',
  'shift+r',
  'd',
  'shift+c',
  'alt+c',
  'alt+v',
  'l',
  'f',
  'alt+f',
  'h',
  'a',
  'shift+a',
  'alt+a',
  '=',
  '+',
  'shift+=',
  'shift++',
  '-',
  '0',
  '.',
  '\\',
  'alt+enter',
  '[',
  ']',
  'alt+[',
  'alt+]',
  'shift+h',
  'shift+l',
  'shift+k',
  'shift+e',
  'shift+u',
  'shift+x',
  'shift+7',
  'shift+8',
  'shift+.',
  'shift+,',
  'shift+>',
  'shift+<',
  'alt+l',
  'alt+t',
  'alt+r',
  'alt+j',
  'alt+k',
  'p',
  '/',
  'shift+/',
  'k',
  'g',
  'alt+g',
  'shift+g',
  'b',
  'i',
  'u',
]);

/** The chord of a key press, with the modifiers other than Cmd. */
export function chordOf(key: string, code: string, shift: boolean, alt: boolean): string {
  const physical = /^Key([A-Z])$/.exec(code)?.[1]?.toLowerCase() ?? /^Digit(\d)$/.exec(code)?.[1];
  const base = physical ?? key.toLowerCase();
  return (alt ? 'alt+' : '') + (shift ? 'shift+' : '') + base;
}

/** Cmd+1–9, Cmd+, and Cmd+N: the app's, relayed from fields and text editing too. */
export function isAppChord(
  key: string,
  code: string,
  mod: boolean,
  shift: boolean,
  alt: boolean,
): boolean {
  if (!mod || shift || alt) return false;
  return /^Digit[1-9]$/.test(code) || code === 'Comma' || key.toLowerCase() === 'n';
}
