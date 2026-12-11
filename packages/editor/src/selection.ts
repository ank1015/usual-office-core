// What is selected in an editor, typed per kind of tab, in the workbook's own terms (paragraph
// IDs, cell addresses, element and slide IDs), so a host can read it, follow it, and send it to
// others as presence. Each kind of tab publishes its own (`publishSelection`); every editor has
// its own store.

import { useSyncExternalStore } from 'react';

import { type EditorInstance, instanceOf, useEditorInstance } from './host.tsx';

/** A place in a document: a paragraph and an offset in its text. */
export type TextPlace = { paragraph: string; at: number };

export type Selected =
  | {
      kind: 'doc';
      tab: string;
      /** Where the selection was started, and the caret. */
      anchor: TextPlace;
      focus: TextPlace;
      /** The text selected, if any. */
      text: string;
    }
  | {
      kind: 'sheet';
      tab: string;
      /** The sheet's ID. */
      sheet: string;
      /** The active cell (`B3`). */
      active: string;
      /** The ranges selected (`A1:C4`), the last one the active cell's. */
      ranges: string[];
    }
  | {
      kind: 'canvas';
      tab: string;
      /** The canvas page shown. */
      page: string | undefined;
      /** The frames selected on it, in the order they were selected. */
      frames: string[];
      /** The elements picked inside the first of them (none when only frames are selected). */
      elements: string[];
    }
  | {
      kind: 'slides';
      tab: string;
      /** The slide shown. */
      slide: string | undefined;
      /** The objects selected on it. */
      objects: string[];
    };

class SelectionStore {
  #value: Selected | undefined;
  readonly #listeners = new Set<(selected: Selected | undefined) => void>();

  readonly get = () => this.#value;

  readonly subscribe = (listener: (selected: Selected | undefined) => void) => {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  };

  set(next: Selected | undefined) {
    if (sameSelection(this.#value, next)) return;
    this.#value = next;
    for (const listener of this.#listeners) listener(next);
  }
}

function sameSelection(a: Selected | undefined, b: Selected | undefined) {
  return JSON.stringify(a) === JSON.stringify(b);
}

/** The editor's selection store. */
export function selectionOf(editor: Pick<EditorInstance, 'instances'>): SelectionStore {
  return instanceOf(editor, SelectionStore, () => new SelectionStore());
}

/** Says what is selected in the editor now; none when no tab shows a selection. */
export function publishSelection(
  editor: Pick<EditorInstance, 'instances'>,
  selected: Selected | undefined,
) {
  selectionOf(editor).set(selected);
}

/**
 * Says that a tab no longer shows a selection (it is no longer shown): the editor's selection is
 * none, unless another tab has already said its own.
 */
export function withdrawSelection(editor: Pick<EditorInstance, 'instances'>, tab: string) {
  const store = selectionOf(editor);
  if (store.get()?.tab === tab) store.set(undefined);
}

/** The editor's selection, drawn again when it changes. */
export function useSelected(): Selected | undefined {
  const store = selectionOf(useEditorInstance());
  return useSyncExternalStore(store.subscribe, store.get);
}
