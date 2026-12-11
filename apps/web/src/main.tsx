import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';

import { configure } from '@usual-office/session';
import { indexedDbBackend } from '@usual-office/session/indexeddb';

import { App } from './App.tsx';
import { currentAuthor } from './editor/comments/author.ts';
import './fonts.css';
import { revokeImageUrls } from './image.ts';
import { parseRoute } from './route.ts';
import './styles.css';

// Workbooks are kept on this device; changes are made under the name the person gave; pictures
// no open workbook shows are let go.
configure({
  backend: indexedDbBackend({ name: 'usual-office-documents' }),
  authorName: currentAuthor,
  assetsReleased: (live) => void revokeImageUrls(live),
});

const root = document.getElementById('root');
if (root === null) throw new Error('index.html has no #root');

const warmBook = () => void import('@usual-office/core').then((m) => m.load({ engines: ['book'] }));

// On direct editor routes, fetch/compile tiny wasm-book immediately in parallel with chunks & IDB;
// the active tab's content engine WASM is loaded lazily by FilePage / chunks.
// On Home (`#/`), defer tiny wasm-book until after Home's first paint (or hover/focus).
const initialRoute = parseRoute(window.location.hash);
if (initialRoute.page !== 'workspace') {
  warmBook();
} else if (typeof requestIdleCallback === 'function') {
  requestIdleCallback(warmBook, { timeout: 1500 });
} else {
  setTimeout(warmBook, 0);
}

createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
