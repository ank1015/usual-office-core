import type * as CanvasChunk from '../canvas/shell/CanvasChunk.tsx';
import type * as DocChunk from '../doc/DocChunk.tsx';
import type * as SheetChunk from '../sheet/SheetChunk.tsx';

export type SheetModule = typeof SheetChunk;
export type CanvasModule = typeof CanvasChunk;
export type DocModule = typeof DocChunk;

let sheetMod: SheetModule | undefined;
let sheetPromise: Promise<SheetModule> | undefined;
let canvasMod: CanvasModule | undefined;
let canvasPromise: Promise<CanvasModule> | undefined;
let docMod: DocModule | undefined;
let docPromise: Promise<DocModule> | undefined;

export function getSheetChunk(): SheetModule | undefined {
  return sheetMod;
}
export function loadSheetChunk(): Promise<SheetModule> {
  if (sheetMod) return Promise.resolve(sheetMod);
  sheetPromise ??= import('../sheet/SheetChunk.tsx').then((m) => {
    sheetMod = m;
    return m;
  });
  return sheetPromise;
}

export function getCanvasChunk(): CanvasModule | undefined {
  return canvasMod;
}
export function loadCanvasChunk(): Promise<CanvasModule> {
  if (canvasMod) return Promise.resolve(canvasMod);
  canvasPromise ??= import('../canvas/shell/CanvasChunk.tsx').then((m) => {
    canvasMod = m;
    return m;
  });
  return canvasPromise;
}

export function getDocChunk(): DocModule | undefined {
  return docMod;
}
export function loadDocChunk(): Promise<DocModule> {
  if (docMod) return Promise.resolve(docMod);
  docPromise ??= import('../doc/DocChunk.tsx').then((m) => {
    docMod = m;
    return m;
  });
  return docPromise;
}
