// What is being found in the open document (DOCS-FIND): whether the Find pane is open, what is
// searched for and how, and what it is replaced with. The pane and the Find and Replace dialog
// share it, as Word's do: what is typed in one is in the other. Kept outside React, as the
// ribbon, the keys and the dialog's host each open them; each editor on a page has its own.

import { useSyncExternalStore } from 'react';

import { currentEditor, type EditorInstance, instanceOf, useEditorInstance } from '../host.tsx';
import { type DocState, docStateOf } from './docState.ts';
import { textOf } from './model.ts';
import { isBuiltIn } from '../extensions/registry.ts';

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

/** What one editor finds in its document (`findOf`): each editor on a page has its own. */
export class Finding {
  #state = CLOSED;
  readonly #listeners = new Set<() => void>();
  readonly #doc: DocState;

  constructor(doc: DocState) {
    this.#doc = doc;
  }

  readonly subscribe = (listener: () => void) => {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  };

  readonly state = (): FindState => this.#state;

  readonly set = (next: Partial<FindState>) => {
    this.#state = { ...this.#state, ...next };
    for (const listener of this.#listeners) listener();
  };

  /** As a model opens: nothing found, nothing open. */
  readonly reset = () => {
    if (this.#state === CLOSED) return;
    this.set(CLOSED);
  };

  /** Opening it: what is selected in one paragraph is what is searched for, as in Word. */
  readonly start = (next: Partial<FindState>) => {
    // The selection as it is now: the keys that open it come before the text says it moved.
    const { finder } = this.#doc.view();
    const index = finder?.current();
    const selection = finder?.selection();
    let { query } = this.#state;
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
    this.set({ ...next, query });
  };

  /** Whether Find is the editor's own: none while a host replaces it (extensions/builtIns.ts). */
  get builtIn(): boolean {
    const { editor } = this.#doc;
    return editor === undefined || isBuiltIn(editor, 'usual-office.find');
  }

  /** Find (Ctrl+F): the Find pane, the keyboard in its box. */
  readonly openPane = () => {
    if (!this.builtIn) return;
    this.start({ pane: true, tab: 'Results', opened: this.#state.opened + 1 });
  };

  readonly toggleNavigation = () => {
    this.set(this.#state.pane ? { pane: false } : { pane: true, tab: 'Headings' });
  };

  /** Insert › Bookmarks › All Bookmarks: as Word's, the Navigation pane's Headings, which lists them. */
  readonly showBookmarks = () => {
    this.set({ pane: true, tab: 'Headings' });
  };
}

/** What `editor` finds. */
export function findOf(editor: Pick<EditorInstance, 'instances'>): Finding {
  return instanceOf(editor, Finding, () => new Finding(docStateOf(editor)));
}

/** What the editor the person works in finds: for a command (`currentDocState`). */
export function currentFinding(): Finding {
  return findOf(currentEditor());
}

/** What this editor finds. */
export function useFinding(): Finding {
  return findOf(useEditorInstance());
}

export function useFind(): FindState {
  const finding = useFinding();
  return useSyncExternalStore(finding.subscribe, finding.state);
}
