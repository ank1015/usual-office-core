// Page events (keys, presses, pastes on `window`) are one editor's (`isEventFor`, host.tsx).
// Code outside React finds the editor from one of its elements, its stage say.

import { hostOf, isEventFor, OUTSIDE } from '../host.tsx';

/** Whether `event` is for the editor `element` is in. */
export function inEditorOf(element: Element | null | undefined, event: Event): boolean {
  return isEventFor(hostOf(element) ?? OUTSIDE, event);
}
