// Help › Keyboard Shortcuts on a canvas (CANVAS-STAGE-033, DOCS-HELP-001): the app's dialog,
// listing the registered commands with their keys now (the host's keymap's) under their groups.
import { keymapRows, openKeyboardShortcuts, type Row } from '../../doc/help/KeyboardShortcuts.tsx';
import { actions, keyCaps, keysNow } from '../actions.ts';
import type { CanvasSession } from '../session.ts';

export function canvasShortcutRows(session: CanvasSession): Row[] {
  const cx = { session, source: 'menu' as const };
  // The commands the host and the extensions gave keys, after the canvas's own.
  const given = keymapRows(session.editor).filter((row) => !actions.get(row.id));
  return [...ownRows(cx), ...given];
}

function ownRows(cx: { session: CanvasSession; source: 'menu' }): Row[] {
  return actions.all().flatMap((action) => {
    if (!action.group) return [];
    const chords = keysNow(action, cx)
      .map((spec) => keyCaps(spec))
      .filter((caps): caps is string[] => caps !== undefined);
    return chords.length === 0
      ? []
      : [{ id: action.id, label: actions.label(action, cx), group: action.group, chords }];
  });
}

export function openCanvasShortcuts(session: CanvasSession): void {
  openKeyboardShortcuts(session.editor, () => canvasShortcutRows(session));
}
