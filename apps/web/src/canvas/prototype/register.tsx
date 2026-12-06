// The prototype part (spec/canvas/prototypes.md): the player behind the shell's Present.

import { setPresenter } from '../shell/present.ts';
import { present } from './present.tsx';

export function register() {
  setPresenter((session, start) => {
    present(session, start.frame ?? session.canvas.flowStart(start.page)?.frame);
  });
}
