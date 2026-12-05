// Show Changes (DOCS-REVIEW-002): the document's recent edits, kept with the file. Each entry is
// what one edit did, where (the paragraph it named) and who made it; a run of the same edit in
// the same paragraph is kept as one entry, so typing a sentence is one entry, not one per key.

import type { Op } from '@usual-office/core';

import type { HistoryEntry } from '../../storage.ts';

/** How many entries a file keeps. */
const KEPT = 200;
/** A run of the same edit in one paragraph, each within this of the last, is one entry. */
const RUN = 2 * 60_000;
/** Edits in one paragraph, each within this of the last, are one card. */
const CARD = 10 * 60_000;

/** The paragraph an edit names first, if it names one. */
export function paragraphOf(ops: readonly Op[]): string | undefined {
  for (const op of ops) {
    if ('paragraph' in op && typeof op.paragraph === 'string') return op.paragraph;
    if (op.type === 'removeParagraphs') return op.paragraphs[0];
    if (op.type === 'insertParagraphs') {
      const first = op.paragraphs[0];
      if (first && 'id' in first && typeof first.id === 'string') return first.id;
    }
  }
  return undefined;
}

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

const KINDS: Record<string, string> = {
  insertText: 'Added text',
  updateField: 'Added text',
  insertNote: 'Added a note',
  deleteText: 'Deleted text',
  formatText: 'Formatted text',
  setParagraph: 'Formatted a paragraph',
  setStyle: 'Changed a style',
  splitParagraph: 'Added a paragraph',
  insertParagraphs: 'Added a paragraph',
  joinParagraphs: 'Removed a paragraph',
  removeParagraphs: 'Removed a paragraph',
  setDocPage: 'Changed the page layout',
  setDocPart: 'Edited a header or footer',
  addComment: 'Commented',
  replyComment: 'Replied to a comment',
  acceptSuggestions: 'Accepted changes',
  rejectSuggestions: 'Rejected changes',
  undo: 'Undid a change',
  redo: 'Redid a change',
};

/** What an edit did, in Word's words; tables, links and the rest by what they changed. */
function kindOf(action: string): string {
  const known = KINDS[action];
  if (known) return known;
  if (/table/i.test(action)) return 'Changed a table';
  if (/link/i.test(action)) return 'Updated links';
  if (/comment|thread/i.test(action)) return 'Changed comments';
  // Older files kept the action's words ("Insert text").
  const words = action.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

export type ChangeCard = {
  author: string | undefined;
  paragraph: string | undefined;
  /** When its last edit was made. */
  at: number;
  /** What its edits did, as one phrase. */
  summary: string;
};

function summaryOf(kinds: ReadonlySet<string>): string {
  const real = [...kinds].filter((k) => k !== 'Undid a change' && k !== 'Redid a change');
  if (real.length === 0) return [...kinds][0] ?? 'Edited';
  if (real.length === 1) return real[0] ?? 'Edited';
  const text = ['Added text', 'Deleted text', 'Added a paragraph', 'Removed a paragraph'];
  return real.every((k) => text.includes(k)) ? 'Edited text' : 'Edited';
}

/** The history as Show Changes lists it: newest first, one card per place edited at a time. */
export function changeCards(history: readonly HistoryEntry[]): ChangeCard[] {
  const cards: (ChangeCard & { kinds: Set<string>; from: number })[] = [];
  for (const entry of history) {
    const last = cards.at(-1);
    const kind = kindOf(entry.action);
    if (
      last !== undefined &&
      last.paragraph === entry.paragraph &&
      last.author === entry.author &&
      entry.at - last.at <= CARD
    ) {
      last.at = entry.at;
      last.kinds.add(kind);
    } else {
      cards.push({
        author: entry.author,
        paragraph: entry.paragraph,
        at: entry.at,
        from: entry.at,
        summary: '',
        kinds: new Set([kind]),
      });
    }
  }
  return cards
    .map(({ kinds, from: _from, ...card }) => ({ ...card, summary: summaryOf(kinds) }))
    .toReversed();
}
