// Keeps a floating box by a cell of the grid, under it (above when there is no room), as the
// grid scrolls and zooms.

import { toA1 } from '@usual-office/core/sheets';
import { useLayoutEffect, useRef } from 'react';

import type { Cell } from './links.ts';

const GAP = 2;
const MARGIN = 4;

/**
 * Where the box goes: by its cell, hidden while the cell is out of view (`cell`); by its cell
 * or else at the grid's top left (`cell-or-grid`); or at the grid's top right, clear of the
 * cells (`corner`).
 */
export type AnchorMode = 'cell' | 'cell-or-grid' | 'corner';

/** The cell's box in the window, while it is drawn and in the grid's view. */
function cellRect(el: HTMLElement, at: Cell) {
  // The grid of the editor the box is in, not another's on the page.
  const grid = (el.closest('.uo-editor') ?? document).querySelector<HTMLElement>(
    '.grid[role="grid"]',
  );
  const cell = grid?.querySelector<HTMLElement>(
    `[role="gridcell"][aria-label="${toA1(at.row, at.col)}"]`,
  );
  if (!grid || !cell) return { grid: grid?.getBoundingClientRect() };
  const rect = cell.getBoundingClientRect();
  const view = grid.getBoundingClientRect();
  const shown =
    rect.bottom > view.top &&
    rect.top < view.bottom &&
    rect.right > view.left &&
    rect.left < view.right;
  return { grid: view, cell: shown ? rect : undefined };
}

function place(el: HTMLElement, at: Cell, open: string, mode: AnchorMode) {
  const { grid, cell } = cellRect(el, at);
  const { width, height } = el.getBoundingClientRect();
  let anchor: DOMRect | undefined;
  if (mode !== 'corner' && at.sheet === open && cell !== undefined) anchor = cell;
  else if (mode === 'cell-or-grid' && grid !== undefined) {
    anchor = new DOMRect(grid.left + 48, grid.top + 8, 0, 0);
  } else if (mode === 'corner' && grid !== undefined) {
    anchor = new DOMRect(grid.right - width - 20, grid.top + 8, 0, 0);
  }
  if (anchor === undefined) {
    el.style.visibility = 'hidden';
    return;
  }
  let top = anchor.bottom + GAP;
  if (top + height > innerHeight - MARGIN) top = Math.max(MARGIN, anchor.top - height - GAP);
  const left = Math.max(MARGIN, Math.min(anchor.left, innerWidth - width - MARGIN));
  const next = { visibility: 'visible', top: `${top}px`, left: `${left}px` };
  for (const [key, value] of Object.entries(next)) {
    if (el.style.getPropertyValue(key) !== value) el.style.setProperty(key, value);
  }
}

/**
 * A ref for the box kept by the cell `at`, while `at` is given. It follows the cell each frame:
 * the grid scrolls natively, between its renders.
 */
export function useCellAnchor<T extends HTMLElement>(
  at: Cell | undefined,
  open: string,
  mode: AnchorMode = 'cell',
) {
  const ref = useRef<T>(null);
  const sheet = at?.sheet;
  const row = at?.row;
  const col = at?.col;
  useLayoutEffect(() => {
    if (sheet === undefined || row === undefined || col === undefined) return;
    let frame = 0;
    const follow = () => {
      if (ref.current !== null) place(ref.current, { sheet, row, col }, open, mode);
      frame = requestAnimationFrame(follow);
    };
    follow();
    return () => cancelAnimationFrame(frame);
  }, [sheet, row, col, open, mode]);
  return ref;
}
