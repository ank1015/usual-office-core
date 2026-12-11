// A presentation's keyboard shortcuts, as PowerPoint's: each a command, which the editor's
// keymap lists and a host may give other keys. The slide, its text and the editor match the keys
// themselves (`Stage.tsx`, `TextEditing.tsx`, `SlidesEditor.tsx`) and ask `slideKeyBlocked`
// before each runs.

import type { KeyboardEvent as ReactKeyboardEvent } from 'react';

import { macPlatform, normalChords } from '../keymap/chords.ts';
import { type KeyCommand, keymapBlocks } from '../keymap/keymap.ts';

const SHORTCUTS: readonly [id: string, label: string, group: string, keys: readonly string[]][] = [
  ['home.undo', 'Undo', 'Editing', ['Mod+Z']],
  ['home.redo', 'Redo', 'Editing', ['Mod+Y', 'Mod+Shift+Z']],
  ['home.find', 'Find', 'Editing', ['Mod+F']],
  ['home.replace', 'Replace', 'Editing', ['Mod+H', 'Mod+Shift+H']],
  ['file.print', 'Print', 'File', ['Mod+P']],
  ['file.search', 'Search for tools, help, and more', 'File', ['Alt+Q']],
  ['home.select-all', 'Select All', 'Editing', ['Mod+A']],
  ['home.cut', 'Cut', 'Editing', ['Mod+X']],
  ['home.copy', 'Copy', 'Editing', ['Mod+C']],
  ['home.duplicate', 'Duplicate', 'Editing', ['Mod+D']],
  ['insert.link', 'Link', 'Insert', ['Mod+K']],
  ['insert.new-comment', 'New Comment', 'Insert', ['Mod+Shift+M']],
  ['home.selection-pane', 'Selection Pane', 'Arrange', ['Mod+F10']],
  ['home.bring-to-front', 'Bring to Front', 'Arrange', ['Mod+Shift+F']],
  ['home.bring-forward', 'Bring Forward', 'Arrange', ['Mod+Alt+Shift+F']],
  ['home.send-backward', 'Send Backward', 'Arrange', ['Mod+Alt+Shift+B']],
  ['home.send-to-back', 'Send to Back', 'Arrange', ['Mod+Alt+Shift+BracketLeft']],
  ['home.bold', 'Bold', 'Text', ['Mod+B']],
  ['home.italic', 'Italic', 'Text', ['Mod+I']],
  ['home.underline', 'Underline', 'Text', ['Mod+U']],
  ['home.align-left', 'Align Left', 'Text', ['Mod+L']],
  ['home.center', 'Center', 'Text', ['Mod+E']],
  ['home.align-right', 'Align Right', 'Text', ['Mod+R']],
  ['home.justify', 'Justify', 'Text', ['Mod+J']],
  ['home.subscript', 'Subscript', 'Text', ['Mod+Shift+Minus']],
  ['home.superscript', 'Superscript', 'Text', ['Mod+Shift+Equal']],
  ['home.grow-font-size', 'Grow Font Size', 'Text', ['Mod+Shift+Period']],
  ['home.shrink-font-size', 'Shrink Font Size', 'Text', ['Mod+Shift+Comma']],
];

const made = new Map<boolean, KeyCommand[]>();
/** A presentation's shortcuts as the keymap lists them. */
export function slidesKeyCommands(mac = macPlatform()): readonly KeyCommand[] {
  let list = made.get(mac);
  if (!list) {
    list = SHORTCUTS.map(([id, label, group, keys]) => ({
      id,
      label,
      group,
      keys: normalChords(keys, mac),
    }));
    made.set(mac, list);
  }
  return list;
}

/** Whether the shortcut `id` may not run for this key press: the host's keymap took it. */
export function slideKeyBlocked(e: KeyboardEvent | ReactKeyboardEvent, id: string): boolean {
  return keymapBlocks('nativeEvent' in e ? e.nativeEvent : e, id);
}
