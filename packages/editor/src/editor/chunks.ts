import type * as CanvasChunk from '../canvas/shell/CanvasChunk.tsx';
import type * as DocChunk from '../doc/DocChunk.tsx';
import type * as SheetChunk from '../sheet/SheetChunk.tsx';
import type * as SlidesChunk from '../slides/SlidesChunk.tsx';

export type SheetModule = typeof SheetChunk;
export type CanvasModule = typeof CanvasChunk;
export type DocModule = typeof DocChunk;
export type SlidesModule = typeof SlidesChunk;

// Shared by every editor on the page: loaded modules, the same for all.
let sheetMod: SheetModule | undefined;
let sheetPromise: Promise<SheetModule> | undefined;
let canvasMod: CanvasModule | undefined;
let canvasPromise: Promise<CanvasModule> | undefined;
let docMod: DocModule | undefined;
let docPromise: Promise<DocModule> | undefined;
let slidesMod: SlidesModule | undefined;
let slidesPromise: Promise<SlidesModule> | undefined;

export function getSheetChunk(): SheetModule | undefined {
  return sheetMod;
}
export function loadSheetChunk(): Promise<SheetModule> {
  if (sheetMod) return Promise.resolve(sheetMod);
  sheetPromise ??= Promise.all([
    import('../sheet/SheetChunk.tsx'),
    import('@usual-office/core').then((m) => m.load({ engines: ['sheets'] })),
  ]).then(([m]) => {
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
  canvasPromise ??= Promise.all([
    import('../canvas/shell/CanvasChunk.tsx'),
    import('@usual-office/core').then((m) => m.load({ engines: ['canvas'] })),
  ]).then(([m]) => {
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
  docPromise ??= Promise.all([
    import('../doc/DocChunk.tsx'),
    import('@usual-office/core').then((m) => m.load({ engines: ['docs'] })),
  ]).then(([m]) => {
    docMod = m;
    return m;
  });
  return docPromise;
}

export function getSlidesChunk(): SlidesModule | undefined {
  return slidesMod;
}
export function loadSlidesChunk(): Promise<SlidesModule> {
  if (slidesMod) return Promise.resolve(slidesMod);
  slidesPromise ??= Promise.all([
    import('../slides/SlidesChunk.tsx'),
    import('@usual-office/core').then((m) => m.load({ engines: ['slides'] })),
  ]).then(([m]) => {
    slidesMod = m;
    return m;
  });
  return slidesPromise;
}
