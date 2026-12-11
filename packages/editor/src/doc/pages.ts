// Where a document's pages are (DOCS-PAGE-001): one under the other, 16 pixels apart, each its
// page size. In CSS pixels at 100%, from the first page's top: zoom scales all of it.

import type { DocPage } from '@usual-office/core/docs';

export type PageSize = Pick<DocPage, 'width' | 'height' | 'margins'>;

/** Letter, with 1 inch margins: a new document's page. */
export const LETTER: DocPage = {
  width: 612,
  height: 792,
  margins: { top: 72, right: 72, bottom: 72, left: 72 },
};

// Section settings may be re-materialized when the paragraph ending a section changes.
// Shared by every editor on the page: kept by the page, which is content.
const pageKeys = new WeakMap<DocPage, string>();
function pageKey(page: DocPage) {
  let key = pageKeys.get(page);
  if (key === undefined) pageKeys.set(page, (key = JSON.stringify(page)));
  return key;
}
export const samePageSetup = (a: DocPage, b: DocPage) => a === b || pageKey(a) === pageKey(b);

/** The space between two pages. */
export const PAGE_GAP = 16;

export const POINTS_PER_INCH = 72;

/** Points in CSS pixels at 100%: an inch is 72 points and 96 pixels. */
export function pixels(points: number): number {
  return (points * 96) / POINTS_PER_INCH;
}

/** Where page `index` (from 0) starts. */
export function pageTop(index: number, page: PageSize = LETTER, gap = PAGE_GAP): number {
  return index * (pixels(page.height) + gap);
}

/**
 * The page (from 0) a place `y` pixels down is on, of `pages`: the gap after a page is its
 * page's, and a place above the first or below the last is on them.
 */
export function pageAt(y: number, pages: number, page: PageSize = LETTER): number {
  const at = Math.floor(y / (pixels(page.height) + PAGE_GAP));
  return Math.min(Math.max(pages - 1, 0), Math.max(0, at));
}

/** What the status bar says of the page the caret is on (from 1), of all of them. */
export function pageStatus(page: number, pages: number): string {
  return `Page ${page} of ${pages}`;
}
