// A deck's pages as File › Print and Download as PDF print them (SLIDES-RENDER-006), and as
// `SlidesView` shows them: each an SVG whose text is text, pictures of what the painter draws
// under it.

import type { CSSProperties } from 'react';

import {
  decodeImages,
  deckPages,
  type DeckSource,
  fontsReady,
  type Handouts,
  type Layout,
  pageSvg,
} from './pages.ts';

export type PrintedPage = { id: string; slide: string; width: number; height: number; svg: string };

/** A canvas as an image's object URL, decoded before it is drawn; the URL goes into `urls`, to
 * revoke once the page is no longer shown. */
async function pictureUrl(canvas: HTMLCanvasElement, urls: string[]): Promise<string> {
  const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, 'image/png'));
  if (!blob) return canvas.toDataURL('image/png');
  const url = URL.createObjectURL(blob);
  urls.push(url);
  // Decoded before printing, so no page prints without its pictures.
  const img = new Image();
  img.src = url;
  await img.decode().catch(() => undefined);
  return url;
}

/**
 * The pages of `slides` in `layout`, as SVG markup. The pictures' URLs are added to `urls`.
 * `live` says whether they are still wanted: none are made once it says no.
 */
export async function printedPages(
  book: DeckSource,
  slides: readonly string[],
  layout: Layout,
  urls: string[],
  { perPage = 6, live = () => true }: { perPage?: Handouts; live?: () => boolean } = {},
): Promise<PrintedPage[]> {
  await fontsReady();
  const image = await decodeImages(book);
  const out: PrintedPage[] = [];
  for (const [i, page] of deckPages(book, slides, layout, perPage).entries()) {
    if (!live()) break;
    const svg = await pageSvg(page, image, (canvas) => pictureUrl(canvas, urls));
    out.push({ id: `${i}`, slide: page.slide, width: page.width, height: page.height, svg });
  }
  return out;
}

/** A printed page's markup, at its own size: what the print holds and a viewer scales. */
export function PrintedSlide({
  page,
  style,
  label,
}: {
  page: PrintedPage;
  style?: CSSProperties;
  label?: string;
}) {
  return (
    <div
      className="sl-print-page"
      role={label === undefined ? undefined : 'group'}
      aria-label={label}
      style={{ width: page.width, height: page.height, ...style }}
      // The page's own markup, made from the deck by pageSvg, its text escaped there.
      // oxlint-disable-next-line react/no-danger
      dangerouslySetInnerHTML={{ __html: page.svg }}
    />
  );
}
