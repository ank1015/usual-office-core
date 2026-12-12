// A document's recent edits, kept with its file (DOCS-REVIEW-002): a run of the same edit in the
// same paragraph by the same author is kept as one entry.

import type { SummaryItem } from '@usual-office/core/sheets';

/** One edit in Show Changes: what it did, where, who made it, and how many in a run. A commit's
 * note carries them (`CommitNote.history`); no engine reads them. */
export type HistoryEntry = {
  at: number;
  action: string;
  sheet?: string | undefined;
  range?: string;
  paragraph?: string | undefined;
  author?: string | undefined;
  count?: number;
  sheetCells?: Pick<Extract<SummaryItem, { kind: 'cells' }>, 'cells' | 'count' | 'sheetName'>;
};

/** How many entries a file keeps. */
const KEPT = 200;
/** A run of the same edit in one paragraph, each within this of the last, is one entry. */
const RUN = 2 * 60_000;

/** The history with one more edit, folded into the last entry when it runs on from it. */
export function withEdit(history: readonly HistoryEntry[], edit: HistoryEntry): HistoryEntry[] {
  const last = history.at(-1);
  if (
    last !== undefined &&
    last.action === edit.action &&
    last.paragraph === edit.paragraph &&
    last.author === edit.author &&
    edit.at - last.at <= RUN
  ) {
    return [...history.slice(0, -1), { ...last, at: edit.at, count: (last.count ?? 1) + 1 }];
  }
  return [...history, edit].slice(-KEPT);
}
