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
        globPatterns: ['**/*.{js,css,html,wasm,svg,woff,woff2,webmanifest}'],
        // The release engine is under 6 MiB, with room to grow and still be precached.
        maximumFileSizeToCacheInBytes: 10 * 1024 * 1024,
        navigateFallback: 'index.html',
        // What the server's Worker answers (apps/server, `run_worker_first` in its wrangler.jsonc)
        // is never the app, and never kept: its API, and the pages agents sign in with (MCP's
        // OAuth). Only the files above are cached; nothing at run time. Each is matched with the
        // address's query, as /authorize?response_type=code.
        navigateFallbackDenylist: [
          /^\/api([/?]|$)/,
          /^\/mcp([/?]|$)/,
          /^\/authorize([/?]|$)/,
          /^\/oauth([/?]|$)/,
          /^\/\.well-known\//,
        ],
      },
      manifest: {
        name: 'Usual Office',
        short_name: 'Usual Office',
        description: 'An office suite that works in your browser, offline.',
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
