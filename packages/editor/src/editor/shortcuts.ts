// A document's keyboard shortcuts, as Word's: each a command (`commandId`), which the editor's
// keymap lists, a host may give other keys, and the ribbon's control of the same name runs too.

import { commandId } from '../extensions/commandId.ts';
import { macPlatform as keysOnMac, normalChords } from '../keymap/chords.ts';
import { currentEditor } from '../host.tsx';
import { type KeyCommand, keymapBlocks, type Keymap, keymapOf } from '../keymap/keymap.ts';

/**
 * The ribbon tab of Word's each command is on, where that is not its group here: a command's ID
 * is its tab and label (`home.bold`), as a ribbon control's is.
 */
const TABS: Record<string, string> = {
  goTo: 'home',
  find: 'home',
  replace: 'home',
  marks: 'home',
  wordCount: 'review',
  shortcuts: 'help',
  tracking: 'review',
  comment: 'insert',
  columnBreak: 'layout',
  updateField: 'references',
  footnote: 'references',
  endnote: 'references',
  spelling: 'review',
};
for (const command of [
  'bold',
  'italic',
  'underline',
  'fontDialog',
  'fontBox',
  'sizeBox',
  'caps',
  'smallCaps',
  'double',
  'words',
  'sub',
  'super',
  'cycleCase',
  'clearChars',
  'growPoint',
  'shrinkPoint',
  'copyFormat',
  'left',
  'center',
  'right',
  'justify',
  'indent',
  'outdent',
  'hanging',
  'unhang',
  'clearPara',
  'bullets',
  'applyStyles',
  'stylesPane',
  'normal',
  'heading1',
  'heading2',
  'heading3',
  'undo',
  'redo',
  'redoRepeat',
  'repeat',
  'selectAll',
  'cut',
  'copy',
  'paste',
  'pasteSpecial',
  'pasteFormatOrText',
])
  TABS[command] = 'home';

/** IDs that are not the tab and label: the ribbon's control of another name, or a shorter one. */
const IDS: Record<string, string> = {
  search: 'file.search',
  grow: 'home.grow-font-size',
  shrink: 'home.shrink-font-size',
  bookmark: 'insert.bookmarks',
  cancel: 'navigation.cancel',
};

/** Physical chords, in modifier order. Space-separated chords are alternatives. */
export type Scope = 'document' | 'table' | 'picture' | 'global';
function binding<T extends string>(
  command: T,
  label: string,
  group: string,
  scope: Scope,
  mac: string,
  windows = mac,
) {
  return {
    id: scope + '.' + command,
    /** The command it runs (`home.bold`): `commands.run`'s ID, and the host's keymap's. */
    commandId: IDS[command] ?? commandId(TABS[command] ?? group, label),
    command,
    label,
    group,
    scope,
    mac: mac.replaceAll('Mod', 'Meta'),
    windows: windows.replaceAll('Mod', 'Ctrl'),
  };
}
export const shortcuts = [
  binding('save', 'Save', 'File', 'global', 'Mod+S'),
  binding('print', 'Print', 'File', 'global', 'Mod+P'),
  binding('search', 'Search for tools, help, and more', 'File', 'global', 'Alt+Q'),
  binding('goTo', 'Go To', 'File', 'global', 'Mod+G F5'),
  binding('find', 'Find', 'File', 'global', 'Mod+F'),
  binding('replace', 'Replace', 'File', 'global', 'Mod+Shift+H Mod+H Ctrl+H', 'Mod+H Mod+Shift+H'),
  binding('zoomIn', 'Zoom In', 'View', 'global', 'Mod+Equal Mod+Shift+Equal'),
  binding('zoomOut', 'Zoom Out', 'View', 'global', 'Mod+Minus'),
  binding('actualSize', '100%', 'View', 'global', 'Mod+0'),
  binding('fit', 'Page Width', 'View', 'global', 'Mod+Alt+0'),
  binding('marks', 'Show/Hide ¶', 'View', 'global', 'Mod+Shift+8 Ctrl+Shift+8', 'Ctrl+Shift+8'),
  binding('wordCount', 'Word Count', 'View', 'global', 'Mod+Shift+G'),
  binding('shortcuts', 'Keyboard Shortcuts', 'View', 'global', 'Mod+Slash'),
  binding('focusNext', 'Next focus area', 'View', 'global', 'F6'),
  binding('focusPrevious', 'Previous focus area', 'View', 'global', 'Shift+F6'),
  // Option or Alt with an arrow moves by word, and the browser takes Ctrl+Page Up/Down.
  binding('nextDocument', 'Next document', 'Navigation', 'global', 'Ctrl+Alt+ArrowRight'),
  binding('previousDocument', 'Previous document', 'Navigation', 'global', 'Ctrl+Alt+ArrowLeft'),
  binding('keyTips', 'Key tips', 'View', 'global', 'Ctrl+Alt', 'Meta+Alt'),
  binding('bold', 'Bold', 'Characters', 'document', 'Mod+B'),
  binding('italic', 'Italic', 'Characters', 'document', 'Mod+I'),
  binding('underline', 'Underline', 'Characters', 'document', 'Mod+U'),
  binding('fontDialog', 'Font dialog', 'Characters', 'document', 'Mod+D'),
  binding('fontBox', 'Font', 'Characters', 'document', 'Mod+Shift+F'),
  binding('sizeBox', 'Font Size', 'Characters', 'document', 'Mod+Shift+P'),
  binding('caps', 'All caps', 'Characters', 'document', 'Mod+Shift+A'),
  binding('smallCaps', 'Small caps', 'Characters', 'document', 'Mod+Shift+K'),
  binding('double', 'Double underline', 'Characters', 'document', 'Mod+Shift+D'),
  binding('words', 'Words-only underline', 'Characters', 'document', 'Mod+Shift+W'),
  binding('sub', 'Subscript', 'Characters', 'document', 'Ctrl+Comma'),
  binding('super', 'Superscript', 'Characters', 'document', 'Ctrl+Shift+Equal', 'Ctrl+Shift+Comma'),
  binding('cycleCase', 'Change Case', 'Characters', 'document', 'Shift+F3'),
  binding(
    'clearChars',
    'Clear character formatting',
    'Characters',
    'document',
    'Mod+Space Ctrl+Space',
    'Mod+Space',
  ),
  binding(
    'grow',
    'Increase Font Size',
    'Characters',
    'document',
    'Mod+Shift+Period Ctrl+Shift+Period',
    'Mod+Shift+Period',
  ),
  binding(
    'shrink',
    'Decrease Font Size',
    'Characters',
    'document',
    'Mod+Shift+Comma Ctrl+Shift+Comma',
    'Ctrl+Shift+BracketLeft',
  ),
  binding(
    'growPoint',
    'Increase size by one point',
    'Characters',
    'document',
    'Mod+BracketRight Ctrl+BracketRight',
    'Mod+BracketRight',
  ),
  binding(
    'shrinkPoint',
    'Decrease size by one point',
    'Characters',
    'document',
    'Mod+BracketLeft Ctrl+BracketLeft',
    'Mod+BracketLeft',
  ),
  binding(
    'copyFormat',
    'Copy formatting',
    'Characters',
    'document',
    'Mod+Shift+C Ctrl+Shift+C',
    'Mod+Shift+C',
  ),
  binding('left', 'Align Left', 'Paragraphs', 'document', 'Mod+L'),
  binding('center', 'Center', 'Paragraphs', 'document', 'Mod+E'),
  binding('right', 'Align Right', 'Paragraphs', 'document', 'Mod+R'),
  binding('justify', 'Justify', 'Paragraphs', 'document', 'Mod+J'),
  binding('indent', 'Increase Indent', 'Paragraphs', 'document', 'Mod+M'),
  binding('outdent', 'Decrease Indent', 'Paragraphs', 'document', 'Mod+Shift+M'),
  binding(
    'hanging',
    'Increase hanging indent',
    'Paragraphs',
    'document',
    'Mod+Alt+Shift+H',
    'Ctrl+Alt+H',
  ),
  binding('unhang', 'Decrease hanging indent', 'Paragraphs', 'document', 'Mod+Shift+T'),
  binding('clearPara', 'Clear paragraph formatting', 'Paragraphs', 'document', '', 'Ctrl+Q'),
  binding('bullets', 'Bullets', 'Paragraphs', 'document', 'Mod+Shift+L'),
  binding('moveUp', 'Move paragraph up', 'Paragraphs', 'document', 'Alt+Shift+ArrowUp'),
  binding('moveDown', 'Move paragraph down', 'Paragraphs', 'document', 'Alt+Shift+ArrowDown'),
  binding('promote', 'Promote level', 'Paragraphs', 'document', 'Alt+Shift+ArrowLeft'),
  binding('demote', 'Demote level', 'Paragraphs', 'document', 'Alt+Shift+ArrowRight'),
  binding('applyStyles', 'Apply Styles', 'Paragraphs', 'document', 'Ctrl+Shift+S'),
  binding('stylesPane', 'Styles Pane', 'Paragraphs', 'document', 'Ctrl+Alt+Shift+S'),
  binding('normal', 'Normal', 'Paragraphs', 'document', 'Mod+Shift+N'),
  binding('heading1', 'Heading 1', 'Paragraphs', 'document', 'Mod+Alt+1'),
  binding('heading2', 'Heading 2', 'Paragraphs', 'document', 'Mod+Alt+2'),
  binding('heading3', 'Heading 3', 'Paragraphs', 'document', 'Mod+Alt+3'),
  binding('pageBreak', 'Page Break', 'Insert', 'document', 'Mod+Enter Ctrl+Enter', 'Mod+Enter'),
  binding('columnBreak', 'Column Break', 'Insert', 'document', 'Mod+Shift+Enter'),
  binding('link', 'Link', 'Insert', 'document', 'Mod+K Ctrl+K', 'Mod+K'),
  binding('equation', 'Equation', 'Insert', 'document', 'Ctrl+Equal', 'Alt+Equal'),
  binding('bookmark', 'Bookmark', 'Insert', 'document', 'Mod+Shift+F5'),
  binding('updateField', 'Update Field', 'References', 'document', 'F9'),
  binding('footnote', 'Insert Footnote', 'Insert', 'document', 'Mod+Alt+F Ctrl+Alt+F', 'Mod+Alt+F'),
  binding('endnote', 'Insert Endnote', 'Insert', 'document', 'Mod+Alt+D Ctrl+Alt+D', 'Mod+Alt+D'),
  binding('copyright', 'Copyright symbol', 'Insert', 'document', 'Mod+Alt+C'),
  binding('registered', 'Registered trademark', 'Insert', 'document', 'Mod+Alt+R'),
  binding('trademark', 'Trademark', 'Insert', 'document', 'Mod+Alt+T'),
  binding('ellipsis', 'Ellipsis', 'Insert', 'document', 'Mod+Alt+Period'),
  binding('nbsp', 'Non-breaking space', 'Insert', 'document', 'Mod+Shift+Space'),
  binding('nbhyphen', 'Non-breaking hyphen', 'Insert', 'document', 'Mod+Shift+Minus'),
  binding('softHyphen', 'Optional hyphen', 'Insert', 'document', 'Ctrl+Minus', 'Ctrl+Alt+Shift+H'),
  binding('emDash', 'Em dash', 'Insert', 'document', 'Mod+Alt+Minus'),
  binding('enDash', 'En dash', 'Insert', 'document', 'Mod+Alt+Shift+Minus'),
  binding('undo', 'Undo', 'Editing', 'document', 'Mod+Z'),
  binding('redo', 'Redo', 'Editing', 'document', 'Mod+Shift+Z'),
  binding('redoRepeat', 'Redo or repeat', 'Editing', 'document', 'Mod+Y'),
  binding('repeat', 'Repeat', 'Editing', 'document', 'F4'),
  binding('selectAll', 'Select All', 'Editing', 'document', 'Mod+A'),
  binding('cut', 'Cut', 'Editing', 'document', 'Mod+X'),
  binding('copy', 'Copy', 'Editing', 'document', 'Mod+C'),
  binding('paste', 'Paste', 'Editing', 'document', 'Mod+V'),
  binding('pasteSpecial', 'Paste Special', 'Editing', 'document', 'Mod+Alt+V'),
  binding(
    'pasteFormatOrText',
    'Paste formatting or plain text',
    'Editing',
    'document',
    'Mod+Shift+V Ctrl+Shift+V',
    'Mod+Shift+V',
  ),
  binding(
    'tracking',
    'Track Changes',
    'Editing',
    'document',
    'Mod+Shift+E Ctrl+Shift+E',
    'Mod+Shift+E',
  ),
  binding('comment', 'New Comment', 'Editing', 'document', 'Mod+Alt+M Ctrl+Alt+M', 'Mod+Alt+M'),
  binding('firstInRow', 'First cell in row', 'Tables', 'table', 'Alt+Home'),
  binding('lastInRow', 'Last cell in row', 'Tables', 'table', 'Alt+End'),
  binding('firstInColumn', 'First cell in column', 'Tables', 'table', 'Alt+PageUp'),
  binding('lastInColumn', 'Last cell in column', 'Tables', 'table', 'Alt+PageDown'),
  binding('rowUp', 'Move rows up', 'Tables', 'table', 'Alt+Shift+ArrowUp'),
  binding('rowDown', 'Move rows down', 'Tables', 'table', 'Alt+Shift+ArrowDown'),
  binding('splitTable', 'Split Table', 'Tables', 'table', 'Mod+Shift+Enter'),
  binding('cellMenu', 'Cell context menu', 'Tables', 'table', 'Shift+F10'),
  binding('leavePicture', 'Leave picture', 'Pictures', 'picture', 'Escape'),
  binding(
    'docEdge',
    'Document start or end',
    'Navigation',
    'document',
    'Ctrl+Home Ctrl+End Meta+Home Meta+End Ctrl+Shift+Home Ctrl+Shift+End Meta+Shift+Home Meta+Shift+End',
  ),
  binding(
    'paraStop',
    'Move by paragraph',
    'Navigation',
    'document',
    'Meta+ArrowUp Meta+ArrowDown Ctrl+ArrowUp Ctrl+ArrowDown Meta+Shift+ArrowUp Meta+Shift+ArrowDown Ctrl+Shift+ArrowUp Ctrl+Shift+ArrowDown',
  ),
  binding(
    'optionPara',
    'Current paragraph boundary',
    'Navigation',
    'document',
    'Alt+ArrowUp Alt+ArrowDown',
  ),
  binding(
    'lineEdge',
    'Start or end of line',
    'Navigation',
    'document',
    'Home End Meta+ArrowLeft Meta+ArrowRight Shift+Home Shift+End Meta+Shift+ArrowLeft Meta+Shift+ArrowRight',
  ),
  binding(
    'screen',
    'Previous or next screen',
    'Navigation',
    'document',
    'PageUp PageDown Shift+PageUp Shift+PageDown',
  ),
  binding(
    'wordStop',
    'Move by word',
    'Navigation',
    'document',
    'Ctrl+ArrowLeft Ctrl+ArrowRight Ctrl+Shift+ArrowLeft Ctrl+Shift+ArrowRight',
  ),
  binding(
    'optionWord',
    'Move by word (Option/Alt)',
    'Navigation',
    'document',
    'Alt+ArrowLeft Alt+ArrowRight',
  ),
  binding(
    'deleteWord',
    'Delete by word',
    'Navigation',
    'document',
    'Alt+Backspace Alt+Delete Ctrl+Backspace Ctrl+Delete',
  ),
  binding('tab', 'Tab or list level', 'Navigation', 'document', 'Tab Shift+Tab'),
  binding(
    'arrows',
    'Move or extend the caret',
    'Navigation',
    'document',
    'ArrowLeft ArrowRight ArrowUp ArrowDown Shift+ArrowLeft Shift+ArrowRight Shift+ArrowUp Shift+ArrowDown',
  ),
  binding('tableTab', 'Next or previous cell', 'Tables', 'table', 'Tab Shift+Tab'),
  binding(
    'cancel',
    'Cancel the current editing tool or leave a document part',
    'Navigation',
    'document',
    'Escape',
  ),
  binding('enter', 'New paragraph', 'Navigation', 'document', 'Enter'),
  binding('softBreak', 'Line Break', 'Navigation', 'document', 'Shift+Enter'),
  binding('context', 'Context menu', 'Navigation', 'document', 'Shift+F10 ContextMenu'),
  binding('spelling', 'Spelling', 'Navigation', 'document', 'F7'),
] as const;
export type Shortcut = (typeof shortcuts)[number];
export const macPlatform = () => /Mac|iPhone|iPad/.test(globalThis.navigator?.platform ?? '');
export const chordOf = (entry: Shortcut, mac = macPlatform()) =>
  entry.command === 'clearPara' && !/Win/.test(globalThis.navigator?.platform ?? '')
    ? ''
    : mac
      ? entry.mac
      : entry.windows;

const symbols: Record<string, string> = {
  Equal: '=',
  Minus: '−',
  Period: '.',
  Comma: ',',
  BracketLeft: '[',
  BracketRight: ']',
  Slash: '/',
  ArrowUp: '↑',
  ArrowDown: '↓',
  ArrowLeft: '←',
  ArrowRight: '→',
};
/**
 * A chord's keys one by one, as Word's Keyboard Shortcuts draws them in key caps: ⌘, ⌥ and ⌃ on
 * a Mac, Shift spelled out.
 */
export function chordKeys(chord: string, mac = macPlatform()) {
  const mods: Record<string, string> = mac ? { Meta: '⌘', Ctrl: '⌃', Alt: '⌥' } : { Meta: 'Win' };
  return chord.split('+').map((k) => mods[k] ?? symbols[k] ?? k);
}

export function displayChord(chord: string, mac = macPlatform()) {
  const mods: Record<string, string> = mac
    ? { Meta: '⌘', Ctrl: '⌃', Alt: '⌥', Shift: '⇧' }
    : { Meta: 'Win' };
  return chord
    .split('+')
    .map((k) => mods[k] ?? symbols[k] ?? k)
    .join(mac ? '' : '+');
}
/** A chord in words, as the search box's hint writes it: "Option + Q" on a Mac, "Alt + Q" elsewhere. */
export function chordWords(chord: string, mac = macPlatform()) {
  const mods: Record<string, string> = mac
    ? { Meta: 'Cmd', Ctrl: 'Control', Alt: 'Option' }
    : { Meta: 'Win' };
  return chord
    .split('+')
    .map((k) => mods[k] ?? k)
    .join(' + ');
}
export const insertedSymbols: Partial<Record<Shortcut['command'], string>> = {
  copyright: '©',
  registered: '®',
  trademark: '™',
  ellipsis: '…',
  nbsp: '\u00a0',
  nbhyphen: '\u2011',
  softHyphen: '\u00ad',
  emDash: '—',
  enDash: '–',
};
// A constant table, built once.
const byLabel = new Map<string, Shortcut>();
for (const entry of shortcuts) {
  byLabel.set(entry.label.toLowerCase(), entry);
  const symbol = insertedSymbols[entry.command];
  if (symbol) byLabel.set(symbol, entry);
}
/**
 * The first keys of the shortcut of that name (or of the symbol it types), as the menus and
 * tooltips draw them (`Meta+B`): the keys it has now in `keymap`, by default the keymap of the
 * editor the person works in.
 */
export function shortcutForLabel(label: string, keymap: Keymap = keymapOf(currentEditor())) {
  const entry = byLabel.get(label) ?? byLabel.get(label.toLowerCase());
  return entry && keymap.shortcutOf(entry.commandId, ownKeys(entry));
}

/** A shortcut's own keys on this platform, normal (`Mod+B`). */
function ownKeys(entry: Shortcut, mac = keysOnMac()) {
  return normalChords(chordOf(entry, mac).split(' '), mac);
}

const keyCommands = new Map<boolean, KeyCommand[]>();
/**
 * A document's shortcuts as the keymap lists them: one command for each ID, with the keys of
 * every scope it has (Word's tables and pictures have some of their own).
 */
export function documentKeyCommands(mac = keysOnMac()): readonly KeyCommand[] {
  const made = keyCommands.get(mac);
  if (made) return made;
  const byId = new Map<string, KeyCommand & { keys: string[] }>();
  for (const entry of shortcuts) {
    const keys = ownKeys(entry, mac);
    if (keys.length === 0) continue;
    const known = byId.get(entry.commandId);
    if (known) known.keys.push(...keys.filter((chord) => !known.keys.includes(chord)));
    else
      byId.set(entry.commandId, {
        id: entry.commandId,
        label: entry.label,
        group: entry.group,
        keys,
      });
  }
  const list = [...byId.values()];
  keyCommands.set(mac, list);
  return list;
}
function indexChords(platform: 'mac' | 'windows') {
  const bindings = new Map<string, Shortcut>();
  for (const entry of shortcuts)
    for (const chord of entry[platform].split(' ').filter(Boolean)) {
      bindings.set(entry.scope + ' ' + chord, entry);
    }
  return bindings;
}
const macChords = indexChords('mac'),
  windowsChords = indexChords('windows');
export function matchShortcut(event: KeyboardEvent, scope: Scope, mac = macPlatform()) {
  if (event.isComposing || event.getModifierState?.('AltGraph')) return;
  const code = event.code || event.key;
  const key = code?.replace(/^Key(?=[A-Z]$)|^Digit(?=\d$)/g, '');
  const modifiers = [
    event.metaKey && 'Meta',
    event.ctrlKey && 'Ctrl',
    event.altKey && 'Alt',
    event.shiftKey && 'Shift',
  ].filter(Boolean);
  if (!/^(Alt|Control|Meta)(Left|Right)?$/.test(key))
    modifiers.push(key?.length === 1 ? key.toUpperCase() : key);
  const chord = modifiers.join('+');
  const entry = (mac ? macChords : windowsChords).get(scope + ' ' + chord);
  // Keys a host gave elsewhere, or a command it gave other keys, are not this shortcut's.
  return entry && chordOf(entry, mac) && !keymapBlocks(event, entry.commandId) ? entry : undefined;
}
