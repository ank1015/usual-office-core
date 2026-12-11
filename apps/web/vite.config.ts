import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

import { canvasRuntime } from '@usual-office/editor/vite';

export default defineConfig({
  define: { UOC_BOUNDARY_PERF: JSON.stringify(process.env['VITE_BOUNDARY_PERF'] === '1') },
  plugins: [
    react(),
    // The canvas frame runtime, built into one script (CANVAS-EDIT-001).
    canvasRuntime(),
    // The app works offline: the service worker keeps every file it is built of, the engine's
    // .wasm too, and serves them when there is no network.
    VitePWA({
      registerType: 'autoUpdate',
      workbox: {
        globPatterns: ['**/*.{js,css,html,wasm,svg,png,woff,woff2,webmanifest}'],
        globIgnores: [
          'harness/**',
          '**/usual_wasm_docs_bg*.wasm',
          '**/usual_wasm_sheets_bg*.wasm',
          '**/usual_wasm_canvas_bg*.wasm',
          '**/usual_wasm_slides_bg*.wasm',
          '**/usual_wasm_io_bg*.wasm',
          '**/spelling-*.js',
        ],
        // The browser suite runs offline against the dev engine, including its function names.
        maximumFileSizeToCacheInBytes: 32 * 1024 * 1024,
        navigateFallback: 'index.html',
        // The harness pages are pages of their own, not the app's.
        navigateFallbackDenylist: [/^\/harness\//],
        runtimeCaching: [
          {
            urlPattern:
              /\/assets\/(?:usual_wasm_(?:docs|sheets|canvas|slides|io)_bg.*\.wasm|spelling-.*\.js)$/,
            handler: 'CacheFirst',
            options: {
              cacheName: 'usual-office-on-demand',
              expiration: { maxEntries: 24 },
              cacheableResponse: { statuses: [0, 200] },
            },
          },
        ],
      },
      manifest: {
        name: 'Usual Office',
        short_name: 'Usual Office',
        description: 'Write and edit documents offline in your browser.',
        start_url: '.',
        display: 'standalone',
        background_color: '#ffffff',
        theme_color: '#1f6f43',
        icons: [
          { src: 'favicon.svg', sizes: 'any', type: 'image/svg+xml' },
          { src: 'logo-light.png', sizes: '1024x1024', type: 'image/png' },
        ],
      },
    }),
  ],
  // The engine's files are in packages/core, outside this folder.
  server: { fs: { allow: ['../..'] } },
  build: {
    target: 'es2024',
    rolldownOptions: {
      // Harness pages: parts of the canvas editor on their own, for the browser tests
      // (canvas/runtime/harness.ts, canvas/io/harness/main.tsx), two editors on one page
      // (harness/twoEditors.tsx), an embedded editor (harness/embed.tsx), one with a keymap
      // (harness/keymap.tsx), two framed editors on the page's backend
      // (packages/embed/src/harness/frames.ts), one with a presence
      // channel, the read-only viewers (harness/viewers.tsx) and examples/custom-extension.
      input: {
        main: 'index.html',
        'canvas-runtime': 'harness/canvas-runtime.html',
        'canvas-panels': 'harness/canvas-panels.html',
        'two-editors': 'harness/two-editors.html',
        embed: 'harness/embed.html',
        keymap: 'harness/keymap.html',
        'embed-frames': 'harness/embed-frames.html',
        'custom-extension': 'harness/custom-extension.html',
        presence: 'harness/presence.html',
        viewers: 'harness/viewers.html',
      },
    },
  },
});
