// What is being found in the open document (DOCS-FIND): whether the Find pane is open, what is
// searched for and how, and what it is replaced with. The pane and the Find and Replace dialog
// share it, as Word's do: what is typed in one is in the other. Kept outside React, as the
// ribbon, the keys and the dialog's host each open them.

import { useSyncExternalStore } from 'react';

import { docView } from './docState.ts';
import { textOf } from './model.ts';

export type FindState = {
  /** The Find pane: shown beside the pages while open. */
  pane: boolean;
  tab: 'Headings' | 'Results';
  /** Counts openings: opening it again gives the keyboard back to its box. */
  opened: number;
  query: string;
  replacement: string;
  matchCase: boolean;
  wholeWord: boolean;
  /** The dialog is open: its matches are shown too. */
  dialog: boolean;
};

const CLOSED: FindState = {
  pane: false,
  tab: 'Results',
  opened: 0,
  query: '',
  replacement: '',
  matchCase: false,
  wholeWord: false,
  dialog: false,
};

let state = CLOSED;
const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function setFind(next: Partial<FindState>) {
  state = { ...state, ...next };
  for (const listener of listeners) listener();
}

export function findState(): FindState {
  return state;
}

export function useFind(): FindState {
  return useSyncExternalStore(subscribe, () => state);
}

/** As a model opens: nothing found, nothing open. */
export function resetFind() {
  if (state === CLOSED) return;
  setFind(CLOSED);
}

/** Opening it: what is selected in one paragraph is what is searched for, as in Word. */
export function startFinding(next: Partial<FindState>) {
  // The selection as it is now: the keys that open it come before the text says it moved.
  const { finder } = docView();
  const index = finder?.current();
  const selection = finder?.selection();
  let { query } = state;
  if (
    index !== undefined &&
    selection !== undefined &&
    index.has(selection.anchor.paragraph) &&
    index.has(selection.focus.paragraph)
  ) {
    const { start, end } = index.ordered(selection);
    const paragraph = index.paragraph(start.paragraph);
    if (paragraph !== undefined && start.paragraph === end.paragraph && start.at < end.at) {
      query = textOf(paragraph).slice(start.at, end.at);
    }
  }
  setFind({ ...next, query });
}

/** Find (Ctrl+F): the Find pane, the keyboard in its box. */
export function openFindPane() {
  startFinding({ pane: true, tab: 'Results', opened: state.opened + 1 });
}

export function toggleNavigation() {
  setFind(state.pane ? { pane: false } : { pane: true, tab: 'Headings' });
}

/** Insert › Bookmarks › All Bookmarks: as Word's, the Navigation pane's Headings, which lists them. */
export function showBookmarks() {
  setFind({ pane: true, tab: 'Headings' });
}
