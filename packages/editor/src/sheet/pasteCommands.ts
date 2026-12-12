import { type PasteMode } from './clipboard.ts';
import type { IconRef } from '../editor/ribbon/Icon.tsx';

type Command = { mode: PasteMode; label: string; icon: IconRef; shortcut?: string };

export const pasteCommand: Command = {
  mode: 'all',
  label: 'Paste',
  icon: 'paste',
  shortcut: 'mod+v',
};

export const pasteSpecialCommands: Command[] = [
  { mode: 'values', label: 'Values only', icon: 'paste-values', shortcut: 'mod+shift+v' },
  { mode: 'formulas', label: 'Formulas only', icon: 'paste-formulas' },
  { mode: 'format', label: 'Formatting only', icon: 'paste-formatting' },
  { mode: 'link', label: 'Paste Link', icon: 'paste-link' },
  { mode: 'widths', label: 'Keep Source Column Widths', icon: 'paste-widths' },
  { mode: 'transposed', label: 'Transpose Rows and Columns', icon: 'paste-transpose' },
];
