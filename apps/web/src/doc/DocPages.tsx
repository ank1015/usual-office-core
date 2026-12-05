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
import { memo, type CSSProperties, type ReactNode, type Ref } from 'react';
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
  separatePages = true,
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
  separatePages?: boolean;
  /** What is drawn over the pages, for its editor to find where things are. */
  contentRef?: Ref<HTMLDivElement> | undefined;
  canvasRef?: Ref<HTMLDivElement> | undefined;
  ruler?: ReactNode;
  children?: ReactNode;
}) {
  const clicks = usePartClicks();
  const style = { ...pageStyles(page, separatePages ? PAGE_GAP : 0), zoom: zoom / 100 };
  return (
    <div
      ref={canvasRef}
      className="doc-canvas"
      data-continuous={!separatePages || undefined}
      role="region"
      aria-label="Document pages"
    >
      {ruler}
      <div className="doc-page-inset">
        <div
          className="doc-pages"
          style={{
            ...style,
            ...(sections && { width: pixels(Math.max(...sections.map((s) => s.page.width))) }),
          }}
        >
          <PaperStack
            pages={pages}
            page={page}
            sections={sections}
            layout={layout}
            separatePages={separatePages}
          />
          <div ref={contentRef} className="doc-content" {...clicks}>
            {children}
          </div>
        </div>
      </div>
    </div>
  );
}

const PaperStack = memo(
  function PaperStack({
    pages,
    sections,
    layout,
    page,
    separatePages,
  }: {
    pages: number;
    sections: { page: DocPage }[] | undefined;
    layout: PageLayout | undefined;
    page: DocPage;
    separatePages: boolean;
  }) {
    return Array.from({ length: Math.max(1, pages) }, (_, i) => {
      const sheet = sections?.[layout?.sections?.sheets[i]?.section ?? 0]?.page ?? page;
      return (
        <div
          key={i}
          className="doc-page"
          style={{ ...pageStyles(sheet, separatePages ? PAGE_GAP : 0), alignSelf: 'center' }}
          aria-hidden="true"
          data-border-hidden={
            borderHidden(
              sheet,
              i - (layout?.sections?.starts[layout.sections.sheets[i]?.section ?? 0] ?? 0),
            ) || undefined
          }
        >
          <ColumnRules page={sheet} layout={layout} number={i} />
          <PageLineNumbers page={sheet} layout={layout} number={i} />
        </div>
      );
    });
  },
  (a, b) =>
    a.layout === b.layout &&
    a.pages === b.pages &&
    a.separatePages === b.separatePages &&
    (a.page === b.page || JSON.stringify(a.page) === JSON.stringify(b.page)) &&
    (a.sections === b.sections || JSON.stringify(a.sections) === JSON.stringify(b.sections)),
);

export function pageStyles(page: DocPage, gap = PAGE_GAP): CSSProperties {
  const { margins, border } = page;
  const lengths: Record<string, string> = {};
  for (const [i, col] of textColumns(page).entries()) {
    lengths['--doc-column-left-' + i] = pixels(col.left) + 'px';
    lengths['--doc-column-width-' + i] = pixels(col.width) + 'px';
  }
  const insets = (['top', 'right', 'bottom', 'left'] as const).map((side) => {
    const distance = border?.offsets?.[side] ?? border?.offset ?? 0;
    return pixels(border?.fromText ? margins[side] - distance : distance) + 'px';
  });
  const widths = (['top', 'right', 'bottom', 'left'] as const).map(
    (side) =>
      pixels(border && (!border.sides || border.sides.includes(side)) ? border.width : 0) + 'px',
  );
  return {
    ...lengths,
    '--doc-page-gap': gap + 'px',
    '--doc-page-stride': pixels(page.height) + gap + 'px',
    '--doc-page-color': page.color,
    '--doc-page-border-offset': insets.join(' '),
    '--doc-page-border-width': widths.join(' '),
    '--doc-page-border-shadow': border?.effect === 'shadow' ? '3px 3px 0 #0005' : undefined,
    '--doc-page-border-color': border?.color,
    '--doc-page-border-style':
      border?.effect === 'threeD' ? 'ridge' : border?.style === 'single' ? 'solid' : border?.style,
    '--doc-page-width': `${pixels(page.width)}px`,
    '--doc-page-height': `${pixels(page.height)}px`,
    '--doc-margin-top': `${pixels(margins.top)}px`,
    '--doc-margin-right': `${pixels(margins.right)}px`,
    '--doc-margin-bottom': `${pixels(margins.bottom)}px`,
    '--doc-margin-left': `${pixels(margins.left)}px`,
  } as CSSProperties;
}

export function borderHidden(page: DocPage, index: number) {
  return page.border?.display === 'firstPage'
    ? index > 0
    : page.border?.display === 'notFirstPage' && index === 0;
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

export function PageLineNumbers({
  page,
  layout,
  number,
}: {
  page: DocPage;
  layout: PageLayout | undefined;
  number: number;
}) {
  const lines = layout?.lineNumbers?.get(number);
  if (!lines?.length) return null;
  const columns = textColumns(page);
  const distance = page.lineNumbers?.distance ?? 6;
  return (
    <div className="doc-line-numbers" aria-hidden="true">
      {lines.map(({ value, column, top, height, left }, i) => (
        <span
          key={i}
          data-line-number={value}
          style={{
            left: left ?? pixels(page.margins.left + (columns[column]?.left ?? 0) - distance),
            top: pixels(page.margins.top) + top,
            lineHeight: `${height}px`,
          }}
        >
          {value}
        </span>
      ))}
    </div>
  );
}
