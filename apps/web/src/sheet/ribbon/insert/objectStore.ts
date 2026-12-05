// What is going on with the sheet's objects, kept outside React like `chartStore.ts`: the
// shape (or text box) chosen to be drawn next, the drawing selected and the one whose text is
// being edited, and the PivotTable selected. The ribbon, the grid's object layer and the
// PivotTable Fields pane all read and set it.

import type { Drawing, DrawingPlacement, Value } from '@usual-office/core/sheets';
import { useSyncExternalStore } from 'react';

/** What a drag on the grid draws next: a shape of the catalog, or a text box. */
export type DrawRequest = { kind: 'shape'; shape: string } | { kind: 'textBox' };

type State = {
  draw: DrawRequest | undefined;
  insert: DrawRequest | undefined;
  /** The selected drawing's ID. */
  drawing: string | undefined;
  drawings: string[];
  /** The drawing whose text is being typed, and the text that started it, if any. */
  editing: { id: string; typed: string } | undefined;
  /** The selected PivotTable's ID. */
  pivot: string | undefined;
  detail?: { row: Value[]; column: Value[]; measure?: number } | undefined;
};

let state: State = {
  draw: undefined,
  insert: undefined,
  drawing: undefined,
  drawings: [],
  editing: undefined,
  pivot: undefined,
};
const listeners = new Set<() => void>();

function set(next: Partial<State>) {
  state = { ...state, ...next };
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export const useObjects = () => useSyncExternalStore(subscribe, () => state);

export function objects() {
  return state;
}

/** Waits for a drag on the grid to draw a shape or text box; Escape cancels. */
export function startDrawing(request: DrawRequest) {
  set({
    draw: request,
    insert: undefined,
    drawing: undefined,
    drawings: [],
    editing: undefined,
    pivot: undefined,
  });
}

export function insertDrawing(request: DrawRequest) {
  set({ draw: undefined, insert: request });
}

export function clearInsert() {
  set({ insert: undefined });
}

export function stopDrawing() {
  if (state.draw !== undefined) set({ draw: undefined });
}

export function selectDrawings(ids: string[], active = ids.at(-1)) {
  if (
    state.drawing === active &&
    state.editing === undefined &&
    ids.length === state.drawings.length &&
    ids.every((id) => state.drawings.includes(id))
  )
    return;
  set({
    drawing: active,
    drawings: ids,
    editing: undefined,
    ...(active ? { pivot: undefined } : {}),
  });
}

export function selectDrawing(id: string | undefined) {
  selectDrawings(id === undefined ? [] : [id]);
}

/** Starts typing in a drawing's text, with `typed` as its first keys (or its text as it is). */
export function editDrawingText(id: string, typed = '') {
  set({ drawing: id, drawings: [id], editing: { id, typed } });
}

export function stopEditingText() {
  if (state.editing !== undefined) set({ editing: undefined });
}

export function selectPivot(id: string | undefined, detail?: State['detail']) {
  if (state.pivot === id && detail === state.detail) return;
  set({
    pivot: id,
    detail,
    ...(id === undefined ? {} : { drawing: undefined, drawings: [], editing: undefined }),
  });
}

/** Leaves every object: a click on the cells does. */
export function leaveObjects() {
  if (state.drawing !== undefined || state.pivot !== undefined || state.editing !== undefined)
    set({ drawing: undefined, drawings: [], editing: undefined, pivot: undefined });
}

type CopiedDrawing = Drawing & { placement: Extract<DrawingPlacement, { type: 'overCells' }> };
let clipboard: CopiedDrawing[] = [];

export function copiedDrawings() {
  return clipboard;
}

export function copyDrawings(drawings: CopiedDrawing[]) {
  clipboard = drawings;
}
