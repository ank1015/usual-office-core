// A sheet's printed pages, as the engine plans them and `PrintPage` draws them: what the print
// view prints, the PDF of chosen tabs holds and `SheetView` shows.

import type { PrintScope, Sheets } from '@usual-office/core/sheets';

import { PrintPage } from './PrintPage.tsx';
import { paperRules, plannedPages, type PlannedPage } from './pages.ts';

export type PrintedPagesOptions = {
  sheet: string;
  scope?: PrintScope;
  ignorePrintArea?: boolean;
  /** For the scope `selection`. */
  selection?: Parameters<Sheets['printPlan']>[0]['selection'];
  /** What a header's `&F` shows. */
  fileName: string;
  /** A sheet's name, for `&A`. */
  names: (sheet: string) => string;
  /** What a header's date and time show. */
  now: Date;
};

/** The pages printed of a sheet (or its workbook), with the cells each draws. */
export function printedPages(workbook: Sheets, options: PrintedPagesOptions): PlannedPage[] {
  const {
    sheet,
    scope = 'sheet',
    ignorePrintArea = false,
    selection,
    fileName,
    names,
    now,
  } = options;
  const planned = workbook.printPlan({
    sheet,
    scope,
    ignorePrintArea,
    ...(scope === 'selection' && selection ? { selection } : {}),
    fields: {
      fileName,
      date: now.toLocaleDateString(),
      time: now.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }),
    },
  });
  return plannedPages(workbook, planned, names);
}

/** The pages on paper, each its own size when printed. */
export function SheetPages({ pages }: { pages: readonly PlannedPage[] }) {
  return (
    <>
      <style>{paperRules(pages)}</style>
      {pages.map(({ plan, page, pageName, sides }, i) => (
        <PrintPage key={i} page={page} plan={plan} sides={sides} pageName={pageName} />
      ))}
    </>
  );
}
