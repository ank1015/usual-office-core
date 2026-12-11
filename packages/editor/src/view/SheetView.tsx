// A sheet as it prints (`SheetView`, from `@usual-office/editor/sheets`): the pages the engine
// plans of the stored grids, each drawn by the print view's `PrintPage` (`SheetPages.tsx`).

import { listBookFiles, openLatestGrids } from '@usual-office/session/indexeddb';

import '../sheet/print/print.css';
import { PrintPage } from '../sheet/print/PrintPage.tsx';
import { printedPages } from '../sheet/print/SheetPages.tsx';
import { useStored, useZoom, type ViewProps, ViewStatus } from './ViewRoot.tsx';

export type SheetViewProps = ViewProps & {
  /** The printed page shown, from 1. None: every page. */
  page?: number | undefined;
};

async function readPages(book: string, tab: string) {
  const files = await listBookFiles(book);
  const file = files.find((f) => f.id === tab);
  if (!file) throw new Error('There is no such tab.');
  if (!file.sheet) throw new Error('The tab is not a sheet.');
  const grids = await openLatestGrids(book);
  if (!grids) return undefined;
  try {
    return printedPages(grids, {
      sheet: file.sheet,
      fileName: file.bookName,
      names: (sheet) => files.find((f) => f.sheet === sheet)?.name ?? '',
      now: new Date(),
    });
  } finally {
    grids.free();
  }
}

/** The sheet's printed pages. */
export function SheetViewPages({ book, tab, page, scale, width }: SheetViewProps) {
  const { value: pages, done, error } = useStored(book, tab, () => readPages(book, tab));
  const first = pages?.[0];
  const zoom = useZoom(first?.plan.paperWidth ?? 0, { scale, width });
  if (!pages?.length)
    return <ViewStatus done={done} error={error} empty="There is nothing to print." />;
  const shown = page === undefined ? pages : pages.slice(page - 1, page);
  return (
    <div className="uo-view-pages">
      {shown.map(({ plan, page: drawn, sides }, i) => {
        const number = (page ?? 1) + i;
        return (
          <div
            key={number}
            className="uo-view-page"
            role="group"
            aria-label={`Page ${number} of ${pages.length}`}
            style={{ width: plan.paperWidth * zoom, height: plan.paperHeight * zoom }}
          >
            <div style={{ zoom }}>
              <PrintPage page={drawn} plan={plan} sides={sides} />
            </div>
          </div>
        );
      })}
    </div>
  );
}
