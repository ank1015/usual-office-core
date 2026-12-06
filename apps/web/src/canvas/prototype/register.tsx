// The prototype part (spec/canvas/prototypes.md): the player behind the shell's Present, the
// Prototype pane, and the connectors drawn over the stage in Prototype mode.

import { setPresenter } from '../shell/present.ts';
import { registerSlot } from '../slots.tsx';
import { present } from './present.tsx';
import { PrototypePane } from './PrototypePane.tsx';
import { ProtoOverlay } from './ProtoOverlay.tsx';

export function register() {
  setPresenter((session, start) => {
    present(session, start.frame ?? session.canvas.flowStart(start.page)?.frame);
  });
  registerSlot('right.prototype', PrototypePane);
  registerSlot('stage.overlay', ProtoOverlay);
}
