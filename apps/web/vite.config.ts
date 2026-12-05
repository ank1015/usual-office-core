import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  plugins: [
    react(),
    // The app works offline: the service worker keeps every file it is built of, the engine's
    // .wasm too, and serves them when there is no network.
    VitePWA({
      registerType: 'autoUpdate',
      workbox: {
        globPatterns: ['**/*.{js,css,html,wasm,svg,png,woff,woff2,webmanifest}'],
        // The release engine is under 6 MiB; a dev engine keeps its function names and is
        // about 12 MiB, and the tests build the app with it.
        maximumFileSizeToCacheInBytes: 24 * 1024 * 1024,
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
  build: { target: 'es2024' },
});
