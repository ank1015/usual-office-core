// A canvas tab in File › Export › Choose Tabs… (CANVAS-IO-010): a PDF of the workbook gives every
// page's visible frames, page by page in reading order, each on a page of its own size as
// CANVAS-IO-006 prints them. The PDF holds at most 40 canvas frames.

import { load } from '@usual-office/core';
import { Canvas } from '@usual-office/core/canvas';
import type { Session } from '@usual-office/session';

import { withEngine } from '../../workbook/others.ts';
import { MAX_PDF_FRAMES } from './exportNames.ts';
import { framePages, framesOf, PrintedFrames, type PrintPage } from './printedFrames.tsx';

export const TOO_MANY_CANVAS_FRAMES = `A PDF holds at most ${MAX_PDF_FRAMES} canvas frames.`;

/** A copy of a canvas tab as the workbook's session has it, with its pictures: the caller frees
 * it. */
async function opened(session: Session, tab: { id: string; name: string }): Promise<Canvas> {
  await load({ engines: ['canvas'] });
  const copy = await withEngine(session, tab.id, (engine) =>
    Canvas.fromJson((engine as Canvas).toJson({ assetData: false }), undefined, {
      assets: session.assets,
    }),
  );
  if (!copy) throw new Error(`${tab.name} is unavailable.`);
  return copy;
}

/** How many frames a canvas tab puts in a PDF. */
export async function canvasFrameCount(session: Session, tab: string): Promise<number> {
  await load({ engines: ['canvas'] });
  return (await withEngine(session, tab, (engine) => framesOf(engine as Canvas).length)) ?? 0;
}

/** The canvas frames a PDF still has room for, shared by the canvas tabs of one export. */
export type FrameRoom = { left: number };

/**
 * A canvas tab's PDF pages: its frames' render forms, a frame too large for a page left out. Its
 * frames take their room from `room`; more than there is refuses the PDF with TOO_MANY.
 */
export async function canvasPdfPages(
  session: Session,
  tab: { id: string; name: string },
  room: FrameRoom = { left: MAX_PDF_FRAMES },
): Promise<PrintPage[]> {
  using canvas = await opened(session, tab);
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
