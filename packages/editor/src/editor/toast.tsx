// Shared editor toasts: a short note at the bottom of the window that something is under way or
// done ("Downloading…"), gone after a few seconds. One at a time; kept outside React, as
// `panels.ts` is, so that menus and commands can show one.

import { useEffect, useSyncExternalStore } from 'react';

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

/**
 * A place for one toast. Docs/Slides/Canvas have the default instance below; a sheet has its own
 * (`sheet/toast.tsx`), shown inside `.sheet-surface`.
 */
export function createToasts() {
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

  function showToast(input: ToastInput) {
    set({ ...normalize(input), key: ++shown });
  }

  function clearToast() {
    set(undefined);
  }

  /** A toast for the editor about to open: leaving this one drops what it shows. */
  let carried: ToastInput | undefined;

  /** Shows a toast in the next editor that opens, as a file opened from the File menu is. */
  function showToastWhenOpened(input: ToastInput) {
    carried = input;
  }

  /** Shows the toast. Rendered once, in the editor; leaving the editor drops it. */
  function Toasts() {
    const current = useSyncExternalStore(subscribe, () => toast);
    useEffect(() => {
      // Dropped once shown, after the effect: React runs it twice on mounting, in development.
      const pending = carried;
      if (pending !== undefined) showToast(pending);
      const shownOnce = setTimeout(() => {
        if (carried === pending) carried = undefined;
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

  return { showToast, clearToast, showToastWhenOpened, Toasts };
}

export const { showToast, clearToast, showToastWhenOpened, Toasts } = createToasts();
