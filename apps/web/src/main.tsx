import { loadCore } from '@usual-office/core';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';

import { App } from './App.tsx';
import './fonts.css';
import './styles.css';

const root = document.getElementById('root');
if (root === null) throw new Error('index.html has no #root');

// Start fetching and compiling the wasm engine immediately without blocking initial render or
// upstream snapshot fetches; engine entry points await `loadCore()` before calling into wasm.
void loadCore();
createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
