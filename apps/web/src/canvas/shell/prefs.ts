// View settings kept per browser (CANVAS-STAGE-001, -019, -029): sidebar widths and split,
// rulers, the pixel grid, and whether the sidebars show. Outlines and Viewing are per session.
import { useSyncExternalStore } from 'react';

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

const KEY = 'usual-office.canvas.view';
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

function read(): CanvasPrefs {
  try {
    const stored = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<CanvasPrefs>;
    const prefs = { ...DEFAULTS };
    for (const key of Object.keys(DEFAULTS) as (keyof CanvasPrefs)[]) {
      const value = stored[key];
      if (typeof value === typeof DEFAULTS[key]) Object.assign(prefs, { [key]: value });
    }
    prefs.leftWidth = Math.min(LEFT_MAX, Math.max(LEFT_MIN, prefs.leftWidth));
    prefs.rightWidth = Math.min(RIGHT_MAX, Math.max(RIGHT_MIN, prefs.rightWidth));
    return prefs;
  } catch {
    return { ...DEFAULTS };
  }
}

let prefs: CanvasPrefs | undefined;
const listeners = new Set<() => void>();

export function canvasPrefs(): CanvasPrefs {
  return (prefs ??= read());
}

export function setCanvasPrefs(change: Partial<CanvasPrefs>): void {
  const current = canvasPrefs();
  let dirty = false;
  for (const key of Object.keys(change) as (keyof CanvasPrefs)[]) {
    if (!Object.is(current[key], change[key])) {
      dirty = true;
      break;
    }
  }
  if (!dirty) return;
  prefs = { ...current, ...change };
  try {
    localStorage.setItem(KEY, JSON.stringify(prefs));
  } catch {
    /* Private mode: kept for this page only. */
  }
  for (const listener of listeners) listener();
}

const onStorage = (e: StorageEvent) => {
  if (e.key !== KEY) return;
  prefs = read();
  for (const listener of listeners) listener();
};

function subscribe(listener: () => void) {
  if (listeners.size === 0) window.addEventListener('storage', onStorage);
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) window.removeEventListener('storage', onStorage);
  };
}

export function useCanvasPrefs(): CanvasPrefs {
  return useSyncExternalStore(subscribe, canvasPrefs);
}

// Per session, shared by every canvas tab of the page: Outlines and the sidebars' tabs.
export type SessionView = {
  outlines: boolean;
  leftTab: 'layers' | 'assets' | 'tokens';
  rightTab: 'design' | 'prototype' | 'html';
};
let sessionView: SessionView = { outlines: false, leftTab: 'layers', rightTab: 'design' };
const sessionListeners = new Set<() => void>();
export function setSessionView(change: Partial<SessionView>): void {
  sessionView = { ...sessionView, ...change };
  for (const listener of sessionListeners) listener();
}
export function getSessionView(): SessionView {
  return sessionView;
}
function subscribeSessionView(listener: () => void) {
  sessionListeners.add(listener);
  return () => sessionListeners.delete(listener);
}
export function useSessionView(): SessionView {
  return useSyncExternalStore(subscribeSessionView, getSessionView);
}
