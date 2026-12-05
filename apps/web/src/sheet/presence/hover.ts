// The cell under this person's mouse, for the others' marks: someone's name shows again while
// the mouse is on their cell. The marks never take the mouse themselves (they would be in the
// way of the cells), so the grid tells where it is.

import { useSyncExternalStore } from 'react';

type Cell = { row: number; col: number } | undefined;

let hovered: Cell;
const listeners = new Set<() => void>();

export function setHovered(cell: Cell): void {
  if (hovered?.row === cell?.row && hovered?.col === cell?.col) return;
  hovered = cell;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useHovered(): Cell {
  return useSyncExternalStore(subscribe, () => hovered);
}
