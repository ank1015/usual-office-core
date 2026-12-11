// The embed as files a page serves (docs/vision.md, layer 5): `embed.js`, its stylesheet
// `embed.css`, `frame.html`, and the chunks, wasm, workers and fonts they load. Every file a
// script asks for is found through `assetsUrl` (src/assets.ts); a stylesheet finds its fonts beside
// it. Nothing is inline, so a page may forbid inline scripts and styles.

import { posix } from 'node:path';

import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

import { canvasRuntime } from '@usual-office/editor/vite';

/** `:root`'s rules for `:host` too: in a shadow root the stylesheet's tokens are the host's. */
const rootAsHost = {
  postcssPlugin: 'usual-office-root-as-host',
  Rule(rule: { selectors: string[] }) {
    if (!rule.selectors.some((s) => s.includes(':root'))) return;
    const selectors = rule.selectors.flatMap((s) =>
      s.includes(':root') ? [s, s.replaceAll(':root', ':host')] : [s],
    );
    if (selectors.length !== rule.selectors.length) rule.selectors = selectors;
  },
};

export default defineConfig({
  base: './',
  define: { UOC_BOUNDARY_PERF: 'false' },
  plugins: [react(), canvasRuntime()],
  css: { postcss: { plugins: [rootAsHost] } },
  experimental: {
    renderBuiltUrl(file, { hostId, hostType }) {
      if (hostType !== 'js') return { relative: true };
      // Through `assetsUrl` where the page set one, else beside the script that asks.
      const near = JSON.stringify(posix.relative(posix.dirname(hostId), file) || file);
      return {
        runtime: `(globalThis.usualOfficeAssets?.(${JSON.stringify(file)}) ?? new URL(${near}, import.meta.url).href)`,
      };
    },
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    cssCodeSplit: false,
    assetsInlineLimit: 0,
    target: 'es2022',
    rollupOptions: {
      input: { embed: 'src/embed.ts', frame: 'frame.html' },
      preserveEntrySignatures: 'exports-only',
      output: {
        entryFileNames: (chunk) =>
          chunk.name === 'embed' ? 'embed.js' : 'chunks/[name]-[hash].js',
        chunkFileNames: 'chunks/[name]-[hash].js',
        // Every part's styles in one sheet (`cssCodeSplit: false`), for a page's `<head>` or a
        // shadow root, at a name the script knows.
        assetFileNames: (asset) =>
          asset.names.some((name) => name.endsWith('.css'))
            ? 'embed.css'
            : 'assets/[name]-[hash][extname]',
      },
    },
  },
  worker: { format: 'es' },
});
