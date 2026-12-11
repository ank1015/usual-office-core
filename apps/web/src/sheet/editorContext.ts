import { createContext, useContext, useState, useSyncExternalStore } from 'react';

import type { Editor } from './editor.tsx';

export class EditorStore {
  #current: Editor;
  #listeners = new Set<() => void>();

  constructor(initial: Editor) {
    this.#current = initial;
  }

  get = (): Editor => this.#current;

  set(next: Editor): void {
    if (this.#current === next) return;
    this.#current = next;
    for (const fn of this.#listeners) fn();
  }

  subscribe = (fn: () => void): (() => void) => {
    this.#listeners.add(fn);
    return () => {
      this.#listeners.delete(fn);
    };
  };
}

/** Explicit Editor override (hidden ribbon tab stand-ins, version history). */
export const EditorContext = createContext<Editor | null>(null);
/** Stable per-workbook store so DocumentScreen doesn't re-render on every sheet edit/selection. */
export const EditorStoreContext = createContext<EditorStore | null>(null);

const noop = () => undefined;
const noopSubscribe = () => noop;
const getNull = () => null;

/** Non-subscribing access to the live Editor store (for event handlers and effects). */
export function useEditorStore(): EditorStore | null {
  return useContext(EditorStoreContext);
}

export function useEditor(): Editor {
  const override = useContext(EditorContext);
  const store = useContext(EditorStoreContext);
  const subscribe = override === null && store !== null ? store.subscribe : noopSubscribe;
  const getSnapshot = override === null && store !== null ? store.get : getNull;
  const stored = useSyncExternalStore(subscribe, getSnapshot);
  const editor = override ?? stored;
  if (editor === null) throw new Error('useEditor is for the spreadsheet editor only.');
  return editor;
}

function createSelectorReader<T>() {
  let cache: { editor: Editor; value: T } | undefined;
  return (editor: Editor, select: (editor: Editor) => T, equal: (a: T, b: T) => boolean): T => {
    if (cache !== undefined && cache.editor === editor) return cache.value;
    const next = select(editor);
    if (cache !== undefined && equal(cache.value, next)) {
      cache = { editor, value: cache.value };
      return cache.value;
    }
    cache = { editor, value: next };
    return next;
  };
}

/** Subscribes to a derived slice of `Editor`, re-rendering only when the selected value changes. */
export function useEditorSelector<T>(
  select: (editor: Editor) => T,
  equal: (a: T, b: T) => boolean = Object.is,
): T {
  const override = useContext(EditorContext);
  const store = useContext(EditorStoreContext);
  const [read] = useState(() => createSelectorReader<T>());
  const subscribe = override === null && store !== null ? store.subscribe : noopSubscribe;
  const getSnapshot = () => {
    const editor = override ?? store?.get() ?? null;
    if (editor === null) throw new Error('useEditorSelector is for the spreadsheet editor only.');
    return read(editor, select, equal);
  };
  return useSyncExternalStore(subscribe, getSnapshot);
}
