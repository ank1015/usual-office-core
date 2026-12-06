// The assets part (spec/canvas/components.md): the left sidebar's Assets tab.

import { registerSlot } from '../slots.tsx';
import { AssetsTab } from './AssetsTab.tsx';

export function register() {
  registerSlot('left.assets', AssetsTab);
}
