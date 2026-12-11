// What is going on with the sheet's objects, kept outside React like `chartStore.ts`: the
// shape (or text box) chosen to be drawn next, the drawing selected and the one whose text is
// being edited, and the PivotTable selected. The ribbon, the grid's object layer and the
// PivotTable Fields pane all read and set it. Each editor has its own (`scope.ts`).

import type { Drawing, DrawingPlacement, Value } from '@usual-office/core/sheets';
import { type InScope, perEditorStore, useSheetScope, useStore } from '../../scope.ts';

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

const storeOf = perEditorStore<State>(() => ({
  draw: undefined,
  insert: undefined,
  drawing: undefined,
  drawings: [],
  editing: undefined,
  pivot: undefined,
}));

function set(at: InScope, next: Partial<State>) {
  const store = storeOf(at);
  store.set({ ...store.get(), ...next });
}

export const useObjects = () => useStore(storeOf(useSheetScope()));

export function objects(at: InScope) {
  return storeOf(at).get();
}

/** Waits for a drag on the grid to draw a shape or text box; Escape cancels. */
export function startDrawing(at: InScope, request: DrawRequest) {
  set(at, {
    draw: request,
    insert: undefined,
    drawing: undefined,
    drawings: [],
    editing: undefined,
    pivot: undefined,
  });
}

export function insertDrawing(at: InScope, request: DrawRequest) {
  set(at, { draw: undefined, insert: request });
}

export function clearInsert(at: InScope) {
  set(at, { insert: undefined });
}

export function stopDrawing(at: InScope) {
  if (objects(at).draw !== undefined) set(at, { draw: undefined });
}

export function selectDrawings(at: InScope, ids: string[], active = ids.at(-1)) {
  const state = objects(at);
  if (
    state.drawing === active &&
    state.editing === undefined &&
    ids.length === state.drawings.length &&
    ids.every((id) => state.drawings.includes(id))
  )
    return;
  set(at, {
    drawing: active,
    drawings: ids,
    editing: undefined,
    ...(active ? { pivot: undefined } : {}),
  });
}

export function selectDrawing(at: InScope, id: string | undefined) {
  selectDrawings(at, id === undefined ? [] : [id]);
}

/** Starts typing in a drawing's text, with `typed` as its first keys (or its text as it is). */
export function editDrawingText(at: InScope, id: string, typed = '') {
  set(at, { drawing: id, drawings: [id], editing: { id, typed } });
}

export function stopEditingText(at: InScope) {
  if (objects(at).editing !== undefined) set(at, { editing: undefined });
}

export function selectPivot(at: InScope, id: string | undefined, detail?: State['detail']) {
  const state = objects(at);
  if (state.pivot === id && detail === state.detail) return;
  set(at, {
    pivot: id,
    detail,
    ...(id === undefined ? {} : { drawing: undefined, drawings: [], editing: undefined }),
  });
}

/** Leaves every object: a click on the cells does. */
export function leaveObjects(at: InScope) {
  const state = objects(at);
  if (state.drawing !== undefined || state.pivot !== undefined || state.editing !== undefined)
    set(at, { drawing: undefined, drawings: [], editing: undefined, pivot: undefined });
}

type CopiedDrawing = Drawing & { placement: Extract<DrawingPlacement, { type: 'overCells' }> };
// Like the system's clipboard, one for the page: drawings copied in one editor paste in another.
let clipboard: CopiedDrawing[] = [];

export function copiedDrawings() {
  return clipboard;
}

export function copyDrawings(drawings: CopiedDrawing[]) {
  clipboard = drawings;
}
