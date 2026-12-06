// The stage's commands (CANVAS-STAGE-002, -033).
import { actions } from '../actions.ts';

export function register(): void {
  actions.register(
    {
      id: 'edit.undo',
      label: 'Undo',
      menu: 'edit',
      section: 'undo',
      order: 100,
      group: 'Edit',
      keys: ['Mod+z'],
      edits: true,
      anywhere: true,
      enabled: ({ session }) => session.view.canUndo,
      run: ({ session }) => session.undo(),
    },
    {
      id: 'edit.redo',
      label: 'Redo',
      menu: 'edit',
      section: 'undo',
      order: 110,
      group: 'Edit',
      keys: ['Mod+Shift+z', 'other:Ctrl+y'],
      edits: true,
      anywhere: true,
      enabled: ({ session }) => session.view.canRedo,
      run: ({ session }) => session.redo(),
    },
  );
}
