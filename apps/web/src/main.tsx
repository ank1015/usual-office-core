import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';

import { App } from './App.tsx';
import './fonts.css';
import { parseRoute } from './route.ts';
import './styles.css';

const root = document.getElementById('root');
if (root === null) throw new Error('index.html has no #root');

const warmCore = () => void import('@usual-office/core').then((m) => m.loadCore());

// On direct editor routes, fetch/compile WASM immediately in parallel with chunks & IDB.
// On Home (`#/`), defer WASM loading until after Home's first paint (or eager hover/focus).
const initialRoute = parseRoute(window.location.hash);
if (initialRoute.page !== 'workspace') {
  warmCore();
} else if (typeof requestIdleCallback === 'function') {
  requestIdleCallback(warmCore, { timeout: 1500 });
} else {
  setTimeout(warmCore, 0);
}

createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
