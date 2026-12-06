// The canvas panels' harness page (harness/canvas-panels.html): a canvas in memory and the
// export, import, prototype, comment, token and asset parts on their own, driven by the browser
// tests through `window.harness`. Not part of the app.

import { loadCore } from '@usual-office/core';
import { Canvas, type Op } from '@usual-office/core/canvas';

import { type ExportRequest, exportElement, exportFrames } from '../exportFrames.ts';

await loadCore();

const context = () => ({
  author: { kind: 'person' as const, id: 'me', name: 'You' },
  at: Date.now(),
});

let canvas = Canvas.create();

async function describe(blob: Blob, name: string) {
  const type = blob.type;
  let width: number | undefined;
  let height: number | undefined;
  if (type.startsWith('image/png') || type.startsWith('image/jpeg')) {
    const bitmap = await createImageBitmap(blob);
    width = bitmap.width;
    height = bitmap.height;
    bitmap.close();
  }
  const text =
    type.startsWith('image/svg') || type.startsWith('text/') ? await blob.text() : undefined;
  return { name, type, size: blob.size, width, height, text };
}

/** The pixel at (x, y) of a PNG or JPEG, as [r, g, b, a]. */
async function pixel(blob: Blob, x: number, y: number) {
  const bitmap = await createImageBitmap(blob);
  const c = new OffscreenCanvas(bitmap.width, bitmap.height);
  const ctx = c.getContext('2d');
  if (!ctx) throw new Error('no 2d context');
  ctx.drawImage(bitmap, 0, 0);
  return Array.from(ctx.getImageData(x, y, 1, 1).data);
}

const lastFiles: Blob[] = [];

const harness = {
  get canvas() {
    return canvas;
  },
  reset() {
    canvas.free();
    canvas = Canvas.create();
  },
  apply(ops: Op[]) {
    return canvas.apply(ops, context()).changes.length;
  },
  addPng(id: string, base64: string, name = `${id}.png`) {
    const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
    canvas.apply([{ type: 'addAsset', id, name, mime: 'image/png', bytes }], context());
  },
  async exportFrames(request: Omit<ExportRequest, 'source'>) {
    const result = await exportFrames({ ...request, source: { canvas } });
    lastFiles.splice(0, lastFiles.length, ...result.files.map((f) => f.blob));
    return {
      notes: result.notes,
      unread: result.unread,
      files: await Promise.all(result.files.map((f) => describe(f.blob, f.name))),
    };
  },
  async exportElement(request: Omit<Parameters<typeof exportElement>[0], 'source'>) {
    const result = await exportElement({ ...request, source: { canvas } });
    lastFiles.splice(0, lastFiles.length, ...result.files.map((f) => f.blob));
    return {
      notes: result.notes,
      files: await Promise.all(result.files.map((f) => describe(f.blob, f.name))),
    };
  },
  pixel(file: number, x: number, y: number) {
    const blob = lastFiles[file];
    if (!blob) throw new Error('no such file');
    return pixel(blob, x, y);
  },
};

declare global {
  interface Window {
    harness: typeof harness;
  }
}
window.harness = harness;
document.body.dataset['ready'] = 'true';
