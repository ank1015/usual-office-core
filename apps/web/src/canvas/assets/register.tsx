// The assets part (spec/canvas/components.md): the left sidebar's Assets tab.

import { actions } from '../actions.ts';
import { registerSlot } from '../slots.tsx';
import { AssetsTab } from './AssetsTab.tsx';
import { componentActions } from './commands.ts';

export function register() {
  registerSlot('left.assets', AssetsTab);
  actions.register(...componentActions());
}
