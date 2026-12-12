// Shared editor toasts: a short note at the bottom of the window that something is under way or
// done ("Downloading…"), gone after a few seconds. One at a time in each editor; kept outside
// React, as `panels.ts` is, so that menus and commands can show one.

import { useEffect, useSyncExternalStore } from 'react';

import { currentEditor, type EditorInstance, instanceOf, useEditorInstance } from '../host.tsx';

/** How long a toast stays. */
const SHOWN_MS = 4000;

export type ToastOptions = {
  text: string;
  title?: string;
  /** Sprite symbol URL (`<use href={icon} />`), rendered at 20 × 20 when present. */
  icon?: string;
  className?: string;
};

export type ToastInput = string | ToastOptions;

type Toast = ToastOptions & { key: number };

function normalize(input: ToastInput): ToastOptions {
  return typeof input === 'string' ? { text: input } : input;
}

/** A toast waiting for the next editor that opens (`showToastWhenOpened`). */
type Carrier = { carried: ToastInput | undefined };

/**
 * A place for one toast. Docs/Slides/Canvas have one in each editor (`toastsOf`); a sheet has its
 * own (`sheet/toast.tsx`), shown inside `.sheet-surface`.
 */
export function createToasts(carrier: Carrier = { carried: undefined }) {
  let toast: Toast | undefined;
  let shown = 0;
  const listeners = new Set<() => void>();

  function set(next: Toast | undefined) {
    toast = next;
    for (const listener of listeners) listener();
  }

  function subscribe(listener: () => void) {
    listeners.add(listener);
    return () => listeners.delete(listener);
  }

  function show(input: ToastInput) {
    set({ ...normalize(input), key: ++shown });
  }

  function clear() {
    set(undefined);
  }

  /** Shows a toast in the next editor that opens, as a file opened from the File menu is: a
   * toast for the editor about to open, as leaving this one drops what it shows. */
  function carry(input: ToastInput) {
    carrier.carried = input;
  }

  /** Shows the toast. Rendered once, in the editor; leaving the editor drops it. */
  function Shown() {
    const current = useSyncExternalStore(subscribe, () => toast);
    useEffect(() => {
      // Dropped once shown, after the effect: React runs it twice on mounting, in development.
      const pending = carrier.carried;
      if (pending !== undefined) show(pending);
      const shownOnce = setTimeout(() => {
        if (carrier.carried === pending) carrier.carried = undefined;
      }, 0);
      return () => {
        clearTimeout(shownOnce);
        set(undefined);
      };
    }, []);
    useEffect(() => {
      if (current === undefined) return;
      const timer = setTimeout(() => {
        if (toast === current) set(undefined);
      }, SHOWN_MS);
      return () => clearTimeout(timer);
    }, [current]);
    if (current === undefined) return null;
    // An alert, not a status: the page's status is whether the file is saved.
    return (
      <div
        key={current.key}
        className={current.className ? `x-toast ${current.className}` : 'x-toast'}
        role="alert"
      >
        {current.icon && (
          <svg width="20" height="20" aria-hidden="true">
            <use href={current.icon} />
          </svg>
        )}
        {current.title && <strong>{current.title}</strong>}
        <span>{current.text}</span>
      </div>
    );
  }

  return { showToast: show, clearToast: clear, showToastWhenOpened: carry, Toasts: Shown };
}

// Per page by nature: the toast carried from an editor that is left to the one that opens next.
const CARRIER: Carrier = { carried: undefined };

/** `editor`'s toasts. */
export function toastsOf(editor: Pick<EditorInstance, 'instances'>) {
  return instanceOf(editor, createToasts, () => createToasts(CARRIER));
}

/** This editor's toasts: `showToast` and the others, for it. */
export function useToasts() {
  return toastsOf(useEditorInstance());
}

/** Shows a toast in `editor`: by default the one the person works in. */
export function showToast(input: ToastInput, editor: EditorInstance = currentEditor()) {
  toastsOf(editor).showToast(input);
}

/** Takes the toast away in `editor`: by default the one the person works in. */
export function clearToast(editor: EditorInstance = currentEditor()) {
  toastsOf(editor).clearToast();
}

/** Shows a toast in the next editor that opens, as a file opened from the File menu is. */
export function showToastWhenOpened(input: ToastInput) {
  CARRIER.carried = input;
}

/** Shows this editor's toast. Rendered once, in the editor. */
export function Toasts() {
  const { Toasts: Shown } = useToasts();
  return <Shown />;
}
