import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  define: { UOC_BOUNDARY_PERF: JSON.stringify(process.env['VITE_BOUNDARY_PERF'] === '1') },
  plugins: [
    react(),
    // The app works offline: the service worker keeps every file it is built of, the engine's
    // .wasm too, and serves them when there is no network.
    VitePWA({
      registerType: 'autoUpdate',
      workbox: {
        globPatterns: ['**/*.{js,css,html,wasm,svg,png,woff,woff2,webmanifest}'],
        // The browser suite runs offline against the dev engine, including its function names.
        maximumFileSizeToCacheInBytes: 32 * 1024 * 1024,
        navigateFallback: 'index.html',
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
    rollupOptions: {
      // Harness pages: parts of the canvas editor on their own, for the browser tests.
      input: {
        main: fileURLToPath(new URL('index.html', import.meta.url)),
        'canvas-panels': fileURLToPath(new URL('harness/canvas-panels.html', import.meta.url)),
      },
    },
  },
});
