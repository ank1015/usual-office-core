// Word's toasts: a short note at the bottom of the window that something is under way or done
// ("Downloading…"), gone after a few seconds. One at a time; kept outside React, as `panels.ts`
// is, so that menus and commands can show one.

import { useEffect, useSyncExternalStore } from 'react';

/** How long a toast stays. */
const SHOWN_MS = 4000;

type Toast = { text: string; key: number; protection?: boolean };

/**
 * A place for one toast. Docs have the one below; a sheet has its own (`sheet/toast.tsx`),
 * shown inside `.sheet-surface`.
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

  function showToast(text: string) {
    set({ text, key: ++shown });
  }

  function showProtectionToast() {
    set({
      text: "Some parts may be view-only and can't be changed.",
      protection: true,
      key: ++shown,
    });
  }

  /** A toast for the editor about to open: leaving this one drops what it shows. */
  let carried: string | undefined;

  /** Shows a toast in the next editor that opens, as a file opened from the File menu is. */
  function showToastWhenOpened(text: string) {
    carried = text;
  }

  /** Shows the toast. Rendered once, in the editor; leaving the editor drops it. */
  function Toasts() {
    const current = useSyncExternalStore(subscribe, () => toast);
    useEffect(() => {
      // Dropped once shown, after the effect: React runs it twice on mounting, in development.
      const text = carried;
      if (text !== undefined) showToast(text);
      const shownOnce = setTimeout(() => {
        if (carried === text) carried = undefined;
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
        className={current.protection ? 'x-toast protection-toast' : 'x-toast'}
        role="alert"
      >
        {current.protection && (
          <>
            <svg width="20" height="20" aria-hidden="true">
              <use href="/sheet/ribbon-protection.svg#lock" />
            </svg>
            <strong>This sheet is protected</strong>
          </>
        )}
        <span>{current.text}</span>
      </div>
    );
  }

  return { showToast, showProtectionToast, showToastWhenOpened, Toasts };
}

export const { showToast, showProtectionToast, showToastWhenOpened, Toasts } = createToasts();
