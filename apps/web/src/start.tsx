import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';

import type { CachingBackend } from '@usual-office/core/backend';
import { configure, type MoveOwn } from '@usual-office/session';

import { App } from './App.tsx';
import { currentAuthor, revokeImageUrls } from '@usual-office/editor';
import '@usual-office/editor/fonts.css';
import '@usual-office/editor/style.css';

import { parseRoute } from './route.ts';

export type StartOptions = {
  /** Where workbooks are kept: this device's (`indexedDbBackend`), or a cache of a log elsewhere
   * (`withLocalCache(remote, indexedDbBackend(...))`). */
  backend: CachingBackend;
  /** Moves own changes past others' (CHANGE-LOG-003), for a backend shared with others. */
  move?: MoveOwn;
  /** Done once `move` is ready, for a host that loads it later. */
  ready?: Promise<unknown>;
};

/** Starts the app in `root` over a backend: the open build's page (main.tsx) and a hosted
 * build's each call it with theirs. */
export function start(root: HTMLElement, options: StartOptions): void {
  // Changes are made under the name the person gave; pictures no open workbook shows are let go.
  configure({
    ...options,
    authorName: currentAuthor,
    assetsReleased: (live) => void revokeImageUrls(live),
  });
  warm();
  createRoot(root).render(
    <StrictMode>
      <App />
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
