// A presentation as it prints (`SlidesView`, from `@usual-office/editor/slides`): the stored
// deck's slides, each the SVG File › Print and Download as PDF make (`export/printed.tsx`), text
// as text.

import { load } from '@usual-office/core';
import { Deck } from '@usual-office/core/slides';
import { readCanvasAssets, readFile } from '@usual-office/session/indexeddb';

import { loadDeckFonts } from '../slides/deckFonts.ts';
import '../slides/export/export.css';
import { PrintedSlide, printedPages, type PrintedPage } from '../slides/export/printed.tsx';
import { useStored, useZoom, type ViewProps, ViewStatus } from './ViewRoot.tsx';

export type SlidesViewProps = ViewProps & {
  /** The slide shown: its number, from 1, or its ID. None: every slide. */
  slide?: number | string | undefined;
};

type Read = { pages: PrintedPage[]; urls: string[] };

async function readSlides(tab: string): Promise<Read | undefined> {
  const [record] = await Promise.all([readFile(tab), load({ engines: ['slides'] })]);
  if (!record) throw new Error('There is no such tab.');
  if (record.kind !== 'slides') throw new Error('The tab is not a presentation.');
  using deck = Deck.fromJson(record.content, await readCanvasAssets(record));
  loadDeckFonts(deck);
  const urls: string[] = [];
  const slides = deck.summary().slides.map((s) => s.id);
  return { pages: await printedPages({ deck }, slides, 'slides', urls), urls };
}

const revoke = ({ urls }: Read) => {
  for (const url of urls) URL.revokeObjectURL(url);
};

/** The presentation's slides. */
export function SlidesViewPages({ book, tab, slide, scale, width }: SlidesViewProps) {
  const { value, done, error } = useStored(book, tab, () => readSlides(tab), revoke);
  const pages = value?.pages;
  const zoom = useZoom(pages?.[0]?.width ?? 0, { scale, width });
  if (!pages?.length) return <ViewStatus done={done} error={error} empty="There are no slides." />;
  const shown =
    slide === undefined
      ? pages
      : typeof slide === 'number'
        ? pages.slice(slide - 1, slide)
        : pages.filter((p) => p.slide === slide);
  return (
    <div className="uo-view-pages">
      {shown.map((page) => {
        const number = pages.indexOf(page) + 1;
        return (
          <div
            key={page.id}
            className="uo-view-page"
            role="group"
            aria-label={`Slide ${number}`}
            style={{ width: page.width * zoom, height: page.height * zoom }}
          >
            <PrintedSlide page={page} style={{ zoom }} />
          </div>
        );
      })}
    </div>
  );
}
