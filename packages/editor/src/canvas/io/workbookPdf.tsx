import { load } from '@usual-office/core';
// A canvas tab in File › Export › Choose Tabs… (CANVAS-IO-010): a PDF of the workbook gives every
// page's visible frames, page by page in reading order, each on a page of its own size as
// CANVAS-IO-006 prints them. The PDF holds at most 40 canvas frames.

import { Canvas } from '@usual-office/core/canvas';

import { type FileRecord, readCanvasAssets, readFile } from '@usual-office/session/indexeddb';
import { MAX_PDF_FRAMES } from './exportNames.ts';
import { framePages, framesOf, PrintedFrames, type PrintPage } from './printedFrames.tsx';

export const TOO_MANY_CANVAS_FRAMES = `A PDF holds at most ${MAX_PDF_FRAMES} canvas frames.`;

async function opened(tab: FileRecord): Promise<Canvas> {
  const [record] = await Promise.all([readFile(tab.id), load({ engines: ['canvas'] })]);
  if (!record) throw new Error(`${tab.name} is unavailable.`);
  return Canvas.fromJson(record.content, await readCanvasAssets(record));
}

/** How many frames a canvas tab puts in a PDF: the stored file, opened with its pictures. */
export async function canvasFrameCount(tab: string): Promise<number> {
  const [record] = await Promise.all([readFile(tab), load({ engines: ['canvas'] })]);
  if (!record) return 0;
  using canvas = Canvas.fromJson(record.content, await readCanvasAssets(record));
  return framesOf(canvas).length;
}

/** The canvas frames a PDF still has room for, shared by the canvas tabs of one export. */
export type FrameRoom = { left: number };

/**
 * A canvas tab's PDF pages: its frames' render forms, a frame too large for a page left out. Its
 * frames take their room from `room`; more than there is refuses the PDF with TOO_MANY.
 */
export async function canvasPdfPages(
  tab: FileRecord,
  room: FrameRoom = { left: MAX_PDF_FRAMES },
): Promise<PrintPage[]> {
  using canvas = await opened(tab);
  const frames = framesOf(canvas);
  if (frames.length > room.left) throw new Error(TOO_MANY_CANVAS_FRAMES);
  room.left -= frames.length;
  const { pages } = await framePages({ canvas, live: () => Promise.resolve(null) }, frames);
  return pages;
}

/** A canvas tab's pages in the workbook's print; `part` keeps its page names its own. */
export function CanvasPdfPart({ pages, part }: { pages: readonly PrintPage[]; part: number }) {
  return (
    <div className="canvas-print-part">
      <PrintedFrames pages={pages} names={`uo-canvas${part}-`} />
    </div>
  );
}
