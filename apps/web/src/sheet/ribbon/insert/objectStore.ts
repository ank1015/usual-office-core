// What is going on with the sheet's objects, kept outside React like `chartStore.ts`: the
// shape (or text box) chosen to be drawn next, the drawing selected and the one whose text is
// being edited, and the PivotTable selected. The ribbon, the grid's object layer and the
// PivotTable Fields pane all read and set it.

import { useSyncExternalStore } from 'react';

/** What a drag on the grid draws next: a shape of the catalog, or a text box. */
export type DrawRequest = { kind: 'shape'; shape: string } | { kind: 'textBox' };

type State = {
  draw: DrawRequest | undefined;
  /** The selected drawing's ID. */
  drawing: string | undefined;
  /** The drawing whose text is being typed, and the text that started it, if any. */
  editing: { id: string; typed: string } | undefined;
  /** The selected PivotTable's ID. */
  pivot: string | undefined;
  /** The selected HTML/JS Component's ID. */
  component: string | undefined;
};

let state: State = {
  draw: undefined,
  drawing: undefined,
  editing: undefined,
  pivot: undefined,
  component: undefined,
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
    drawing: undefined,
    editing: undefined,
    pivot: undefined,
    component: undefined,
  });
}

export function stopDrawing() {
  if (state.draw !== undefined) set({ draw: undefined });
}

export function selectDrawing(id: string | undefined) {
  if (state.drawing === id && state.editing?.id !== id) return;
  set({
    drawing: id,
    editing: undefined,
    ...(id === undefined ? {} : { pivot: undefined, component: undefined }),
  });
}

/** Starts typing in a drawing's text, with `typed` as its first keys (or its text as it is). */
export function editDrawingText(id: string, typed = '') {
  set({ drawing: id, editing: { id, typed }, component: undefined });
}

export function stopEditingText() {
  if (state.editing !== undefined) set({ editing: undefined });
}

export function selectPivot(id: string | undefined) {
  if (state.pivot === id) return;
  set({
    pivot: id,
    ...(id === undefined ? {} : { drawing: undefined, editing: undefined, component: undefined }),
  });
}

export function selectComponent(id: string | undefined) {
  if (state.component === id) return;
  set({
    component: id,
    ...(id === undefined ? {} : { drawing: undefined, editing: undefined, pivot: undefined }),
  });
}

/** Leaves every object: a click on the cells does. */
export function leaveObjects() {
  if (
    state.drawing !== undefined ||
    state.pivot !== undefined ||
    state.editing !== undefined ||
    state.component !== undefined
  )
    set({ drawing: undefined, editing: undefined, pivot: undefined, component: undefined });
}
