// View settings kept for the person (CANVAS-STAGE-001, -019, -029): sidebar widths and split,
// rulers, the pixel grid, and whether the sidebars show. Outlines and Viewing are per session.
import { useCallback, useSyncExternalStore } from 'react';

import {
  type EditorHost,
  instanceOf,
  preferencesOf,
  useOptionalEditorHost,
  usePreference,
} from '../../host.tsx';
import { definePreference, type Preferences } from '../../preferences.ts';
import type { CanvasSession } from '../session.ts';

export type CanvasPrefs = {
  leftWidth: number;
  rightWidth: number;
  /** The Pages list's height in the left sidebar. */
  pagesHeight: number;
  rulers: boolean;
  pixelGrid: boolean;
  left: boolean;
  right: boolean;
  /** Whether an HTML tab's right sidebar shows (an HTML tab has no left one). */
  pageRight: boolean;
};

export const DEFAULTS: CanvasPrefs = {
  leftWidth: 240,
  rightWidth: 280,
  pagesHeight: 160,
  rulers: false,
  pixelGrid: true,
  left: true,
  right: true,
  pageRight: true,
};

/** The limits (CANVAS-STAGE-001). */
export const LEFT_MIN = 200;
export const LEFT_MAX = 400;
export const RIGHT_MIN = 240;
export const RIGHT_MAX = 400;
export const PAGES_MIN = 62;
export const TABS_MIN = 144;

// The person's, among the host's preferences.
const PREFS = definePreference<CanvasPrefs>('canvas-view', (kept) => {
  const stored = (kept && typeof kept === 'object' ? kept : {}) as Partial<CanvasPrefs>;
  const prefs = { ...DEFAULTS };
  for (const key of Object.keys(DEFAULTS) as (keyof CanvasPrefs)[]) {
    const value = stored[key];
    if (typeof value === typeof DEFAULTS[key]) Object.assign(prefs, { [key]: value });
  }
  prefs.leftWidth = Math.min(LEFT_MAX, Math.max(LEFT_MIN, prefs.leftWidth));
  prefs.rightWidth = Math.min(RIGHT_MAX, Math.max(RIGHT_MIN, prefs.rightWidth));
  return prefs;
});

export function canvasPrefs(preferences: Preferences = preferencesOf()): CanvasPrefs {
  return PREFS.get(preferences);
}

export function setCanvasPrefs(
  change: Partial<CanvasPrefs>,
  preferences: Preferences = preferencesOf(),
): void {
  const current = PREFS.get(preferences);
  const keys = Object.keys(change) as (keyof CanvasPrefs)[];
  if (keys.every((key) => Object.is(current[key], change[key]))) return;
  PREFS.set(preferences, { ...current, ...change });
}

export function useCanvasPrefs(): CanvasPrefs {
  return usePreference(PREFS);
}

// Per editor, shared by every canvas tab it shows: Outlines and the sidebars' tabs. Each editor
// on a page has its own (its host's `instances`); a canvas shown outside an editor, the page's.
export type SessionView = {
  outlines: boolean;
  leftTab: 'layers' | 'assets' | 'tokens';
  rightTab: 'design' | 'prototype' | 'html';
};
type ViewStore = { view: SessionView; listeners: Set<() => void> };
const newView = (): ViewStore => ({
  view: { outlines: false, leftTab: 'layers', rightTab: 'design' },
  listeners: new Set(),
});
const outside = newView();
function viewStore(host: Pick<EditorHost, 'instances'> | undefined): ViewStore {
  return host ? instanceOf(host as EditorHost, newView, newView) : outside;
}
export function setSessionView(session: CanvasSession, change: Partial<SessionView>): void {
  const store = viewStore(session.host);
  store.view = { ...store.view, ...change };
  for (const listener of store.listeners) listener();
}
export function getSessionView(session: CanvasSession): SessionView {
  return viewStore(session.host).view;
}
export function useSessionView(): SessionView {
  const store = viewStore(useOptionalEditorHost());
  return useSyncExternalStore(
    useCallback(
      (listener: () => void) => {
        store.listeners.add(listener);
        return () => store.listeners.delete(listener);
      },
      [store],
    ),
    () => store.view,
  );
}
