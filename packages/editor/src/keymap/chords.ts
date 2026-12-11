// Keys as a host writes them and as the keymap compares them: `Mod+Shift+B`. A chord names
// physical keys, as Word's shortcuts do, so it means the same on every keyboard layout:
//
// - modifiers `Mod` (⌘ on a Mac, Ctrl elsewhere), `Ctrl`, `Meta` (⌘, the Windows key), `Alt`
//   (⌥), `Shift`, in any order and any case (`Cmd`, `Control`, `Option` are the same);
// - then a key: a letter or digit (`B`, `1`), a key's name (`Enter`, `F9`, `ArrowUp`, `Space`,
//   `Equal`, `Slash`), its `KeyboardEvent.code` (`KeyB`, `Digit1`), or the character it types on
//   a US keyboard (`=`, `/`, `.`); a shifted one (`>`, `%`) is that key with Shift.
//
// A chord is kept in one form (`normalChord`): `Mod` for ⌘ on a Mac and for Ctrl elsewhere,
// modifiers in the order Mod, Ctrl, Meta, Alt, Shift, and the key's name.

/** The key under each character a US keyboard types without Shift. */
const UNSHIFTED: Record<string, string> = {
  '=': 'Equal',
  '-': 'Minus',
  '.': 'Period',
  ',': 'Comma',
  '/': 'Slash',
  '\\': 'Backslash',
  ';': 'Semicolon',
  "'": 'Quote',
  '`': 'Backquote',
  '[': 'BracketLeft',
  ']': 'BracketRight',
  ' ': 'Space',
};

/** The key under each character a US keyboard types with Shift. */
const SHIFTED: Record<string, string> = {
  '!': '1',
  '@': '2',
  '#': '3',
  $: '4',
  '%': '5',
  '^': '6',
  '&': '7',
  '*': '8',
  '(': '9',
  ')': '0',
  _: 'Minus',
  '+': 'Equal',
  '>': 'Period',
  '<': 'Comma',
  '?': 'Slash',
  ':': 'Semicolon',
  '"': 'Quote',
  '~': 'Backquote',
  '{': 'BracketLeft',
  '}': 'BracketRight',
  '|': 'Backslash',
};

const NAMES = [
  'Enter',
  'Escape',
  'Tab',
  'Backspace',
  'Delete',
  'Insert',
  'Home',
  'End',
  'PageUp',
  'PageDown',
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
  'Space',
  'ContextMenu',
  ...Object.values(UNSHIFTED),
];
const ALIASES: Record<string, string> = {
  esc: 'Escape',
  up: 'ArrowUp',
  down: 'ArrowDown',
  left: 'ArrowLeft',
  right: 'ArrowRight',
  del: 'Delete',
  return: 'Enter',
  spacebar: 'Space',
  pgup: 'PageUp',
  pgdn: 'PageDown',
};
const BY_LOWER = new Map(NAMES.map((name) => [name.toLowerCase(), name]));

const MODIFIERS: Record<string, Modifier> = {
  mod: 'Mod',
  ctrl: 'Ctrl',
  control: 'Ctrl',
  meta: 'Meta',
  cmd: 'Meta',
  command: 'Meta',
  win: 'Meta',
  super: 'Meta',
  alt: 'Alt',
  option: 'Alt',
  opt: 'Alt',
  shift: 'Shift',
};
type Modifier = 'Mod' | 'Ctrl' | 'Meta' | 'Alt' | 'Shift';
const ORDER: readonly Modifier[] = ['Mod', 'Ctrl', 'Meta', 'Alt', 'Shift'];

export const macPlatform = () =>
  /Mac|iPhone|iPad/.test(globalThis.navigator?.platform || globalThis.navigator?.userAgent || '');

/** A key's name (`B`, `1`, `Equal`, `F9`), and whether its character implies Shift. */
function keyName(text: string): { key: string; shift: boolean } | undefined {
  if (text.length === 1) {
    if (/[a-z0-9]/i.test(text)) return { key: text.toUpperCase(), shift: false };
    const unshifted = UNSHIFTED[text];
    if (unshifted) return { key: unshifted, shift: false };
    const shifted = SHIFTED[text];
    return shifted ? { key: shifted, shift: true } : undefined;
  }
  const code = /^(?:Key([A-Z])|Digit([0-9]))$/i.exec(text);
  if (code) return { key: (code[1] ?? code[2] ?? '').toUpperCase(), shift: false };
  if (/^f([1-9]|1[0-9]|2[0-4])$/i.test(text)) return { key: text.toUpperCase(), shift: false };
  if (/^Numpad/i.test(text)) return { key: 'Numpad' + text.slice(6), shift: false };
  const lower = text.toLowerCase();
  const name = BY_LOWER.get(lower) ?? ALIASES[lower];
  return name ? { key: name, shift: false } : undefined;
}

/**
 * A chord in the one form the keymap compares (`Mod+Shift+Period`), or `undefined` when it names
 * no key. On a Mac ⌘ is `Mod`; elsewhere Ctrl is. A chord of modifiers alone (`Ctrl+Alt`) needs
 * two of them.
 */
export function normalChord(text: string, mac = macPlatform()): string | undefined {
  const trimmed = text.trim();
  if (trimmed === '') return undefined;
  // The last part may itself be "+" ("Mod++").
  const parts = trimmed.endsWith('++')
    ? [...trimmed.slice(0, -2).split('+'), '+']
    : trimmed.split('+').map((part) => part.trim());
  const held = new Set<Modifier>();
  let key: string | undefined;
  for (const [at, part] of parts.entries()) {
    const modifier = MODIFIERS[part.toLowerCase()];
    if (modifier && (at < parts.length - 1 || parts.length > 1)) {
      held.add(modifier);
      continue;
    }
    if (at !== parts.length - 1 || part === '') return undefined;
    const named = keyName(part);
    if (!named) return undefined;
    key = named.key;
    if (named.shift) held.add('Shift');
  }
  // ⌘ is Mod on a Mac, Ctrl elsewhere: one name for one key.
  if (held.has(mac ? 'Meta' : 'Ctrl')) {
    held.delete(mac ? 'Meta' : 'Ctrl');
    held.add('Mod');
  }
  if (key === undefined && held.size < 2) return undefined;
  return [...ORDER.filter((m) => held.has(m)), ...(key === undefined ? [] : [key])].join('+');
}

/** Several chords, normal, each once; those that name no key are left out. */
export function normalChords(
  keys: string | readonly string[] | null | undefined,
  mac = macPlatform(),
): string[] {
  const list = keys == null ? [] : typeof keys === 'string' ? [keys] : keys;
  const out: string[] = [];
  for (const text of list) {
    const chord = normalChord(text, mac);
    if (chord !== undefined && !out.includes(chord)) out.push(chord);
  }
  return out;
}

type KeyLike = Pick<
  KeyboardEvent,
  'key' | 'code' | 'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey' | 'isComposing'
>;

/** The chord a key press is, normal (`Mod+B`); `undefined` while composing text. */
export function eventChord(event: KeyLike, mac = macPlatform()): string | undefined {
  if (event.isComposing) return undefined;
  const code = event.code || '';
  const modifierKey = /^(Alt|Control|Meta|Shift|OS)(Left|Right)?$/.test(code || event.key);
  const named = modifierKey
    ? undefined
    : code
      ? keyName(code.replace(/^(Key|Digit)(?=.$)/, ''))
      : keyName(event.key);
  const parts = [
    event.metaKey && 'Meta',
    event.ctrlKey && 'Ctrl',
    event.altKey && 'Alt',
    event.shiftKey && 'Shift',
  ].filter((p): p is string => typeof p === 'string');
  if (named) parts.push(named.key);
  else if (!modifierKey) return undefined;
  return normalChord(parts.join('+'), mac);
}

/**
 * A normal chord with its modifiers as the keys pressed (`Meta+Shift+B` on a Mac,
 * `Ctrl+Shift+B` elsewhere): the form the editors' menus and tooltips draw (`displayChord`).
 */
export function physicalChord(chord: string, mac = macPlatform()): string {
  return chord
    .split('+')
    .map((part) => (part === 'Mod' ? (mac ? 'Meta' : 'Ctrl') : part))
    .toSorted((a, b) => rank(a) - rank(b))
    .join('+');
}

/**
 * A normal chord as a sheet's controls write keys (`mod+shift+.`, shown by `shortcutText` as
 * Excel does); one with Ctrl or ⌘ apart from `Mod` as `physicalChord` gives it.
 */
export function sheetChord(chord: string, mac = macPlatform()): string {
  const parts = chord.split('+');
  if (parts.includes('Ctrl') || parts.includes('Meta')) return physicalChord(chord, mac);
  const key = parts.pop() ?? '';
  const character = Object.entries(UNSHIFTED).find(([, under]) => under === key)?.[0];
  const shown = key === 'Space' ? 'space' : (character ?? key.toLowerCase());
  return [...parts.map((part) => part.toLowerCase()), shown].join('+');
}

const PHYSICAL_ORDER = ['Meta', 'Ctrl', 'Alt', 'Shift'];
function rank(part: string) {
  const at = PHYSICAL_ORDER.indexOf(part);
  return at === -1 ? PHYSICAL_ORDER.length : at;
}

/** The character a key types on a US keyboard, with or without Shift. */
function typed(key: string, shift: boolean): string {
  if (/^[A-Z]$/.test(key)) return shift ? key : key.toLowerCase();
  if (shift) {
    const symbol = Object.entries(SHIFTED).find(([, under]) => under === key)?.[0];
    if (symbol) return symbol;
  }
  if (/^[0-9]$/.test(key)) return key;
  const character = Object.entries(UNSHIFTED).find(([, under]) => under === key)?.[0];
  return character ?? key;
}

/** What a key press of `chord` would be (`new KeyboardEvent('keydown', init)`), on a US layout. */
export function keyEventInit(chord: string, mac = macPlatform()): KeyboardEventInit {
  const parts = chord.split('+');
  const last = parts.at(-1) ?? '';
  // A chord of modifiers alone (`Ctrl+Alt`) presses the last of them.
  const alone = (ORDER as readonly string[]).includes(last);
  const held = new Set(alone ? parts : parts.slice(0, -1));
  const has = (m: string) => held.has(m);
  const mod = has('Mod');
  const shift = has('Shift');
  const pressed = last === 'Mod' ? (mac ? 'Meta' : 'Ctrl') : last;
  const key = alone ? (pressed === 'Ctrl' ? 'Control' : pressed) : last;
  const code = /^[A-Z]$/.test(key) ? 'Key' + key : /^[0-9]$/.test(key) ? 'Digit' + key : key;
  return {
    key: alone ? key : typed(key, shift),
    code: alone ? key + 'Left' : code,
    metaKey: has('Meta') || (mod && mac),
    ctrlKey: has('Ctrl') || (mod && !mac),
    altKey: has('Alt'),
    shiftKey: shift,
    bubbles: true,
    cancelable: true,
    composed: true,
  };
}
