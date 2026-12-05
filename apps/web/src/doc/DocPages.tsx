// A document's pages as Word shows them (DOCS-PAGE-001): white pages of its page size, a thin
// grey border round each, one under the other 16 pixels apart, centred on the editor's grey,
// which scrolls. Zoom scales the pages and what is on them (CSS `zoom`, so that what is laid
// out on them is laid out at 100% and measured as shown).
//
// The content is drawn over the pages, from the first page's top left, in pixels at 100%:
// where each page and its margins are is `pages.ts`, and the margins are given to it as CSS
// variables (`--doc-margin-top`…).

import './doc.css';

import type { DocPage } from '@usual-office/core';
import type { CSSProperties, ReactNode, Ref } from 'react';
import { usePartClicks } from './parts/pageClicks.ts';

import { NOTE_RULE } from './parts/footnoteLayout.ts';
import { textColumns } from './columns.ts';
import type { PageLayout } from './Piece.tsx';
import { LETTER, pixels, PAGE_GAP } from './pages.ts';

export function DocPages({
  pages,
  sections,
  layout,
  zoom,
  page = LETTER,
  contentRef,
  canvasRef,
  ruler,
  children,
}: {
  pages: number;
  sections?: { page: DocPage }[];
  layout?: PageLayout;
  /** In percent. */
  zoom: number;
  page?: DocPage | undefined;
  /** What is drawn over the pages, for its editor to find where things are. */
  contentRef?: Ref<HTMLDivElement> | undefined;
  canvasRef?: Ref<HTMLDivElement> | undefined;
  ruler?: ReactNode;
  children?: ReactNode;
}) {
  const clicks = usePartClicks();
  const style = { ...pageStyles(page), zoom: zoom / 100 };
  return (
    <div ref={canvasRef} className="doc-canvas" role="region" aria-label="Document pages">
      {ruler}
      <div className="doc-page-inset">
        <div
          className="doc-pages"
          style={{
            ...style,
            ...(sections && { width: pixels(Math.max(...sections.map((s) => s.page.width))) }),
          }}
        >
          {Array.from({ length: Math.max(1, pages) }, (_, i) => {
            const sheet = sections?.[layout?.sections?.sheets[i]?.section ?? 0]?.page ?? page;
            return (
              <div
                key={i}
                className="doc-page"
                style={{ ...pageStyles(sheet), alignSelf: 'center' }}
                aria-hidden="true"
              >
                <ColumnRules page={sheet} layout={layout} number={i} />
              </div>
            );
          })}
          <div ref={contentRef} className="doc-content" {...clicks}>
            {children}
          </div>
        </div>
      </div>
    </div>
  );
}

export function pageStyles(page: DocPage): CSSProperties {
  const { margins, border } = page;
  const lengths: Record<string, string> = {};
  for (const [i, col] of textColumns(page).entries()) {
    lengths['--doc-column-left-' + i] = pixels(col.left) + 'px';
    lengths['--doc-column-width-' + i] = pixels(col.width) + 'px';
  }
  return {
    ...lengths,
    '--doc-page-stride': pixels(page.height) + PAGE_GAP + 'px',
    '--doc-page-color': page.color,
    '--doc-page-border-offset': border === undefined ? undefined : `${pixels(border.offset)}px`,
    '--doc-page-border-width': border === undefined ? undefined : `${pixels(border.width)}px`,
    '--doc-page-border-color': border?.color,
    '--doc-page-border-style': border?.style === 'single' ? 'solid' : border?.style,
    '--doc-page-width': `${pixels(page.width)}px`,
    '--doc-page-height': `${pixels(page.height)}px`,
    '--doc-margin-top': `${pixels(margins.top)}px`,
    '--doc-margin-right': `${pixels(margins.right)}px`,
    '--doc-margin-bottom': `${pixels(margins.bottom)}px`,
    '--doc-margin-left': `${pixels(margins.left)}px`,
  } as CSSProperties;
}

export function ColumnRules({
  page,
  layout,
  number,
}: {
  page: DocPage;
  layout: PageLayout | undefined;
  number: number;
}) {
  if (!page.columns?.line || page.columns.count < 2) return null;
  let height = pixels(page.height - page.margins.top - page.margins.bottom);
  for (const pieces of layout?.pieces.values() ?? [])
    for (const piece of pieces)
      if (piece.page === number && piece.noteTop !== undefined)
        height = Math.min(height, piece.noteTop - NOTE_RULE);
  const setup = page.columns;
  return textColumns(page)
    .slice(1)
    .map(({ left }, i) => (
      <span
        key={i}
        aria-hidden="true"
        className="doc-column-rule"
        style={{
          left: pixels(page.margins.left + left - (setup.gaps?.[i] ?? setup.spacing) / 2),
          height,
        }}
      />
    ));
}
