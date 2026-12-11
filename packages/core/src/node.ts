// The engine in Node (and so on a server, or in a Worker that can read files): the same split
// per-engine wasm modules as the browser's, read from their files beside this package. Import
// this module there instead of loading the engine by `fetch`.

import { readFileSync } from 'node:fs';

import { loadBookSync } from './book.ts';
import { loadCanvasSync } from './canvas.ts';
import { loadDocsSync } from './index.ts';
import { loadIoSync } from './io.ts';
import { loadSheetsSync } from './sheets.ts';
import { loadSlidesSync } from './slides.ts';
import { loadWorkerSync } from './worker.ts';

export * from './index.ts';
export { Workbook } from './sheets.ts';

/** Loads the book-structure WASM module synchronously in Node. */
export function loadBookNode(): void {
  loadBookSync(readFileSync(new URL('../wasm-book/usual_wasm_book_bg.wasm', import.meta.url)));
}

/** Loads the document engine WASM module synchronously in Node. */
export function loadDocsNode(): void {
  loadDocsSync(readFileSync(new URL('../wasm-docs/usual_wasm_docs_bg.wasm', import.meta.url)));
}

/** Loads the spreadsheet engine WASM module synchronously in Node. */
export function loadSheetsNode(): void {
  loadSheetsSync(
    readFileSync(new URL('../wasm-sheets/usual_wasm_sheets_bg.wasm', import.meta.url)),
  );
}

/** Loads the canvas engine WASM module synchronously in Node. */
export function loadCanvasNode(): void {
  loadCanvasSync(
    readFileSync(new URL('../wasm-canvas/usual_wasm_canvas_bg.wasm', import.meta.url)),
  );
}

/** Loads the slides engine WASM module synchronously in Node. */
export function loadSlidesNode(): void {
  loadSlidesSync(
    readFileSync(new URL('../wasm-slides/usual_wasm_slides_bg.wasm', import.meta.url)),
  );
}

/** Loads the lazy Office I/O WASM module synchronously in Node. */
export function loadIoNode(): void {
  loadIoSync(readFileSync(new URL('../wasm-io/usual_wasm_io_bg.wasm', import.meta.url)));
}

/** Loads all five split browser engine WASM modules and the Office I/O WASM synchronously in Node. */
export function loadCoreNode(): void {
  loadBookNode();
  loadDocsNode();
  loadSheetsNode();
  loadCanvasNode();
  loadSlidesNode();
  loadIoNode();
}

/** Loads the headless Cloudflare DO / server worker WASM synchronously in Node. */
export function loadWorkerNode(): void {
  loadWorkerSync(
    readFileSync(new URL('../wasm-worker/usual_wasm_worker_bg.wasm', import.meta.url)),
  );
}
