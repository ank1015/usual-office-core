// The canvas's links in the editor (CANVAS-LINK-010): Paste Link and the linked element's
// commands, and the marks over the stage.

import { actions } from '../actions.ts';
import { registerSlot } from '../slots.tsx';
import { linkActions } from './commands.ts';
import { LinkMarks } from './LinkMarks.tsx';
import { LinkWatcher } from './LinkWatcher.ts';

export function register() {
  actions.register(...linkActions());
  registerSlot('stage.overlay', LinkMarks);
  registerSlot('stage.overlay', LinkWatcher);
}
