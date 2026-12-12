// Keys held down that change what a press does (CANVAS-STAGE-005, -021): Space pans, Z zooms,
// ⌥ measures. Not while typing in a field. The frame runtime's relayed keys count too.
import { useSyncExternalStore } from 'react';

export type Held = { space: boolean; z: boolean; alt: boolean };

// Per page by nature: the keys held down are the keyboard's, whichever editor has it.
export const held: Held = { space: false, z: false, alt: false };
let snapshot: Held = { ...held };
const listeners = new Set<() => void>();

function changed() {
  snapshot = { ...held };
  for (const listener of listeners) listener();
}

function typing(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLElement &&
    (target.isContentEditable || target.matches('input, textarea, select'))
  );
}

/** A key went down or up (from the page, or relayed from a frame). */
export function setHeld(
  key: string,
  code: string,
  down: boolean,
  target: EventTarget | null = null,
) {
  if (down && typing(target)) return;
  let change = false;
  if (key === ' ' || code === 'Space') {
    change = held.space !== down;
    held.space = down;
  } else if (code === 'KeyZ' && !down) {
    change = held.z;
    held.z = false;
  } else if (key === 'Alt') {
    change = held.alt !== down;
    held.alt = down;
  }
  if (change) changed();
}

/** Z held with no modifier, in the stage (the Zoom tool). */
export function setZoomHeld(down: boolean) {
  if (held.z === down) return;
  held.z = down;
  changed();
}

export function releaseAll() {
  if (!held.space && !held.z && !held.alt) return;
  held.space = held.z = held.alt = false;
  changed();
}

function subscribeHeld(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function getHeldSnapshot(): Held {
  return snapshot;
}

export function useHeld(): Held {
  return useSyncExternalStore(subscribeHeld, getHeldSnapshot);
}
