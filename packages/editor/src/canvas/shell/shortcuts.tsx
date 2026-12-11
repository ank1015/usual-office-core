// Help › Keyboard Shortcuts on a canvas (CANVAS-STAGE-033, DOCS-HELP-001): the app's dialog,
// listing the registered commands with keys under their groups.
import { openKeyboardShortcuts, type Row } from '../../doc/help/KeyboardShortcuts.tsx';
import { actions, keyCaps } from '../actions.ts';
import type { CanvasSession } from '../session.ts';

export function canvasShortcutRows(session: CanvasSession): Row[] {
  const cx = { session, source: 'menu' as const };
  return actions.all().flatMap((action) => {
    if (!action.group) return [];
    const chords = (action.keys ?? [])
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
