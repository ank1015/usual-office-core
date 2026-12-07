// A canvas tab in File › Export › Choose Tabs… (CANVAS-IO-010): a PDF of the workbook gives every
// page's visible frames, page by page in reading order, each on a page of its own size as
// CANVAS-IO-006 prints them. The PDF holds at most 40 canvas frames.

import { Canvas } from '@usual-office/core/canvas';

import { type FileRecord, readCanvasAssets, readFile } from '../../storage.ts';
import { MAX_PDF_FRAMES, pdfPageSize } from './exportNames.ts';
import { renderWithData } from './frameImage.ts';
import { printableHtml } from './printReady.ts';
import { FrameOnPage, type PrintPage } from './PrintPreview.tsx';

export const TOO_MANY_CANVAS_FRAMES = `A PDF holds at most ${MAX_PDF_FRAMES} canvas frames.`;

/** Every page's visible frames, page by page in reading order. */
function framesOf(canvas: Canvas): string[] {
  return canvas.pages().flatMap((p) => canvas.readingOrder(p.id, { standalone: true }));
}

async function opened(tab: FileRecord): Promise<Canvas> {
  const record = await readFile(tab.id);
  if (!record) throw new Error(`${tab.name} is unavailable.`);
  return Canvas.fromJson(record.content, await readCanvasAssets(tab.id));
}

/** How many frames a canvas tab puts in a PDF. */
export async function canvasFrameCount(tab: string): Promise<number> {
  const record = await readFile(tab);
  if (!record) return 0;
  using canvas = Canvas.fromJson(record.content);
  return framesOf(canvas).length;
}

/** A canvas tab's PDF pages: its frames' render forms, a frame too large for a page left out. */
export async function canvasPdfPages(tab: FileRecord): Promise<PrintPage[]> {
  using canvas = await opened(tab);
  const source = { canvas, live: () => Promise.resolve(null) };
  const pages: PrintPage[] = [];
  for (const id of framesOf(canvas)) {
    const entry = canvas.frame(id);
    const page = pdfPageSize(entry);
    if (!page) continue;
    const rendered = await renderWithData(source, id);
    pages.push({
      id,
      name: entry.name,
      width: entry.width,
      height: entry.height,
      page,
      html: printableHtml(rendered.html),
    });
  }
  return pages;
}

/** A canvas tab's pages in the workbook's print; `part` keeps its page names its own. */
export function CanvasPdfPart({ pages, part }: { pages: readonly PrintPage[]; part: number }) {
  return (
    <div className="canvas-print-part">
      <style>
        {pages
          .map(
            (page, i) =>
              `@page uo-canvas${part}-${i} { size: ${page.page.width}px ${page.page.height}px; margin: 0 }`,
          )
          .join('\n')}
      </style>
      {pages.map((page, i) => (
        <div
          key={page.id}
          className="canvas-print-page"
          aria-label={page.name}
          style={{
            page: `uo-canvas${part}-${i}`,
            width: page.page.width,
            height: page.page.height,
          }}
        >
          <FrameOnPage page={page} title={page.name} />
        </div>
      ))}
    </div>
  );
}
