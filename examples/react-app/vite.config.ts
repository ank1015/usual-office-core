// The editor needs Vite for what its modules import besides JavaScript (stylesheets, workers,
// wasm, word lists) and one plugin of its own: `canvasRuntime`, the script a canvas tab's
// frames run.

import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

import { canvasRuntime } from '@usual-office/editor/vite';

export default defineConfig({
  plugins: [react(), canvasRuntime()],
  build: { target: 'es2022' },
});
