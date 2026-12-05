// How this person views a page, not what the file holds: the width it is shown at, whether its
// code is open beside it, whether it fills the window alone (`full`, View's Full Screen), how
// to restart the open frame, and Edit mode with what is
// selected in it.

import { useSyncExternalStore } from 'react';

export type Device = 'desktop' | 'tablet' | 'phone';

/** The width a page is shown at, in CSS pixels; the whole width for a desktop. */
export const DEVICE_WIDTHS: Record<Device, number | undefined> = {
  desktop: undefined,
  tablet: 768,
  phone: 390,
};

/** The element selected in Edit mode, as the page shows it (decision 0022). */
export type Selected = {
  id: string;
  /** Lowercased. */
  tag: string;
  /** Its text, when it holds no elements (and so can be edited in place); else `null`. */
  text: string | null;
  /** Its computed style, for the ribbon to show: `color`, `font-size`, `text-align`… */
  styles: Record<string, string>;
  /** The element with an ID it is in, and the next one beside it: where to insert after it. */
  parent: string | null;
  next: string | null;
};

type PageView = {
  device: Device;
  code: boolean;
  full: boolean;
  reload: (() => void) | undefined;
  /** Edit mode: a click selects an element instead of acting on the page. */
  edit: boolean;
  selected: Selected | undefined;
  /** An element to select, once the page has it (one just inserted). */
  choose: { id: string; count: number } | undefined;
  /** The sites the workbook's pages may reach, open to change (decision 0023). */
  sites: boolean;
};

const DEFAULTS: PageView = {
  device: 'desktop',
  code: false,
  full: false,
  reload: undefined,
  edit: false,
  selected: undefined,
  choose: undefined,
  sites: false,
};
let view = DEFAULTS;
const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function setPageView(next: Partial<PageView>) {
  view = { ...view, ...next };
  for (const listener of listeners) listener();
}

/** Selects an element of the page once it is there: one just inserted, say. */
export function chooseElement(id: string) {
  setPageView({ choose: { id, count: (view.choose?.count ?? 0) + 1 } });
}

export function pageView(): PageView {
  return view;
}

export function reloadPage() {
  view.reload?.();
}

/** As a workbook opens. */
export function resetPageView() {
  view = DEFAULTS;
}

export function usePageView(): PageView {
  return useSyncExternalStore(subscribe, () => view);
}
