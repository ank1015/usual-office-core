// The tokens part (spec/canvas/tokens.md): the left sidebar's Tokens tab.

import { registerSlot } from '../slots.tsx';
import { TokensTab } from './TokensTab.tsx';

export function register() {
  registerSlot('left.tokens', TokensTab);
}
