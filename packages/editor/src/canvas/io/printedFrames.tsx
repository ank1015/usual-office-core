// A canvas's frames as PDF and Print draw them (CANVAS-IO-006, -010), and as `CanvasView` shows
// them: one page per frame, at the frame's size (scaled down to fit a PDF page), each holding
// the frame's render form in a sandboxed iframe so text stays text.

import type { CSSProperties } from 'react';

import { pdfPageSize } from './exportNames.ts';
import { type ExportSource, renderWithData } from './frameImage.ts';
import { printableHtml } from './printReady.ts';

export type PrintPage = {
  id: string;
  name: string;
  width: number;
  height: number;
  /** The page's size, the frame scaled down to fit when larger than a PDF page. */
  page: { width: number; height: number; scale: number };
  html: string;
};

/** Every visible frame of a canvas page in reading order, or of every page, in turn. */
export function framesOf(canvas: ExportSource['canvas'], page?: string): string[] {
  const pages = page === undefined ? canvas.pages().map((p) => p.id) : [page];
  return pages.flatMap((p) => canvas.readingOrder(p, { standalone: true }));
}

/**
 * The printed pages of `frames`, in this order: each frame's render form, made ready to print.
 * A frame too large for a PDF page is left out, its name in `left`.
 */
export async function framePages(
  source: ExportSource,
  frames: readonly string[],
): Promise<{ pages: PrintPage[]; left: string[] }> {
  const pages: PrintPage[] = [];
  const left: string[] = [];
  for (const id of frames) {
    const entry = source.canvas.frame(id);
    const page = pdfPageSize(entry);
    if (!page) {
      left.push(entry.name);
      continue;
    }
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
  return { pages, left };
}

/** The frame's render form at its own size, scaled to its page. */
export function FrameOnPage({ page, title }: { page: PrintPage; title: string }) {
  return (
    <iframe
      title={title}
      sandbox="allow-scripts"
      srcDoc={page.html}
      style={{
        width: page.width,
        height: page.height,
        transform: page.page.scale === 1 ? undefined : `scale(${page.page.scale})`,
      }}
    />
  );
}

/** One printed page: a frame on paper of its page's size. */
export function FramePage({
  page,
  style,
  label,
}: {
  page: PrintPage;
  style?: CSSProperties;
  label?: string;
}) {
  return (
    <div
      className="canvas-print-page"
      role={label === undefined ? undefined : 'group'}
      aria-label={label ?? page.name}
      style={{ width: page.page.width, height: page.page.height, ...style }}
    >
      <FrameOnPage page={page} title={page.name} />
    </div>
  );
}

/** The pages for the browser's print, each named `<names><i>` for its size. */
export function PrintedFrames({ pages, names }: { pages: readonly PrintPage[]; names: string }) {
  return (
    <>
      <style>
        {pages
          .map(
            (page, i) =>
              `@page ${names}${i} { size: ${page.page.width}px ${page.page.height}px; margin: 0 }`,
          )
          .join('\n')}
      </style>
      {pages.map((page, i) => (
        <FramePage key={page.id} page={page} style={{ page: `${names}${i}` }} />
      ))}
    </>
  );
}
