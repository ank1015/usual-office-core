import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';

import type { Backend } from '@usual-office/core/backend';
import type { MoveOwn } from '@usual-office/session';
import type { IndexedDbBackend } from '@usual-office/session/indexeddb';

import { App } from './App.tsx';
import '@usual-office/editor/fonts.css';
import '@usual-office/editor/style.css';

import { parseRoute } from './route.ts';

export type StartOptions = {
  /** Where workbooks are kept: this device's (`indexedDbBackend`), or a cache of a log elsewhere
   * (`withLocalCache(remote, indexedDbBackend(...))`). One that tells when its database waits for
   * other pages to upgrade (`upgradeBlocked`, `onUpgradeBlocked`) has the page ask them to close. */
  backend: Backend & Partial<Pick<IndexedDbBackend, 'upgradeBlocked' | 'onUpgradeBlocked'>>;
  /** Moves own changes past others' (CHANGE-LOG-003), for a backend shared with others. */
  move?: MoveOwn;
  /** Done once `move` is ready: no workbook is opened before, for a host that loads it later. */
  ready?: Promise<unknown>;
};

/** Starts the app in `root` over a backend: the open build's page (main.tsx) and a hosted
 * build's each call it with theirs. */
export function start(root: HTMLElement, options: StartOptions): void {
  warm();
  createRoot(root).render(
    <StrictMode>
      <App {...options} />
    </StrictMode>,
  );
}

const warmBook = () => void import('@usual-office/core').then((m) => m.load({ engines: ['book'] }));

// On direct editor routes, fetch/compile tiny wasm-book immediately in parallel with chunks & IDB;
// the active tab's content engine WASM is loaded lazily by FilePage / chunks.
// On Home (`#/`), defer tiny wasm-book until after Home's first paint (or hover/focus).
function warm() {
  const initialRoute = parseRoute(window.location.hash);
  if (initialRoute.page !== 'workspace') {
    warmBook();
  } else if (typeof requestIdleCallback === 'function') {
    requestIdleCallback(warmBook, { timeout: 1500 });
  } else {
    setTimeout(warmBook, 0);
  }
}
