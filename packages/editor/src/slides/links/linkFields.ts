// Link fields (SLIDES-TAB-006): a text field showing a value of a sheet of the same workbook, a
// cell, a range's first value or a named value, as the sheet shows it, and following it while
// the editor is open. One is pasted from cells copied in this workbook, with Paste Options' Link
// (LINK-UI-002).
import type { LinkReference, LinkValue } from '@usual-office/core/links';
import type { Op } from '@usual-office/core/slides';
import { useEffect } from 'react';

import { referenceAttribute } from '../../dataLinks/clipboard.ts';
import { resolveSheet } from '../../dataLinks/sheetSources.ts';
import { onlyDeck, sheetTabs } from '../charts/charts.ts';
import type { SlidesBook } from '../slidesBook.ts';

/** The reference copied cells of this workbook carry in their HTML (LINK-SHEET-001). */
export function pastedReference(book: SlidesBook, html: string): LinkReference | undefined {
  if (!html.includes(referenceAttribute)) return undefined;
  const raw = new DOMParser()
    .parseFromString(html, 'text/html')
    .querySelector(`[${referenceAttribute}]`)
    ?.getAttribute(referenceAttribute);
  try {
    const ref = JSON.parse(raw ?? 'null') as Partial<LinkReference> | null;
    if (
      !ref ||
      ref.file !== book.workbook.id ||
      typeof ref.part !== 'string' ||
      typeof ref.shown !== 'string' ||
      !sheetTabs(book).some((t) => t.tab === ref.part)
    )
      return undefined;
    const at = ref.at;
    if (at && 'range' in at && typeof at.range === 'string')
      return { file: ref.file, part: ref.part, at: { range: at.range }, shown: ref.shown };
    if (at && 'anchor' in at && typeof at.anchor === 'string')
      return { file: ref.file, part: ref.part, at: { anchor: at.anchor }, shown: ref.shown };
  } catch {
    // Not a reference.
  }
  return undefined;
}

/** A value as one line of text: as its source shows it, a range's first value. */
export function shownText(value: LinkValue): string {
  if (value.type === 'value') return value.text ?? String(value.value);
  if (value.type === 'table') return value.rows[0]?.[0]?.text ?? '';
  if (value.type === 'text') return value.paragraphs.map((p) => p.text).join(' ');
  return value.alt ?? '';
}

/** What a link field shows now; undefined when its source cannot be read (it keeps its text). */
async function valueOf(book: SlidesBook, ref: LinkReference): Promise<string | undefined> {
  if (ref.file !== book.workbook.id) return undefined;
  const tab = sheetTabs(book).find((t) => t.tab === ref.part);
  if (!tab) return undefined;
  const grids = await book.grids();
  if (!grids) return undefined;
  const r = resolveSheet(grids, { id: tab.tab, name: tab.name, sheet: tab.sheet }, ref);
  return r.value ? shownText(r.value) : undefined;
}

/** Every link field shows its source's value: the ones that differ are set, with no undo step
 * of their own. */
export async function followLinkFields(book: SlidesBook): Promise<void> {
  let fields;
  try {
    fields = book.deck.linkFields();
  } catch {
    return;
  }
  const ops: Op[] = [];
  for (const f of fields) {
    const text = await valueOf(book, f.link);
    if (text !== undefined && text !== f.text)
      ops.push({ type: 'refreshField', target: f.target, at: f.at, text });
  }
  if (!ops.length) return;
  // The deck may have changed while the values were read: only fields still where they were.
  const now = book.deck.linkFields();
  const still = ops.filter(
    (op) => op.type === 'refreshField' && now.some((f) => f.target === op.target && f.at === op.at),
  );
  try {
    book.follow(still);
  } catch {
    // A field that went meanwhile.
  }
}

/** Keeps the deck's link fields following their sources while the editor is open. */
export function useLinkFields(book: SlidesBook): void {
  useEffect(() => {
    let pending = false;
    const check = () => {
      if (pending) return;
      pending = true;
      queueMicrotask(() => {
        pending = false;
        void followLinkFields(book);
      });
    };
    check();
    const stopSheets = book.workbook.on('change', ({ change }) => {
      if (!onlyDeck(change, book.tab)) check();
    });
    const stopDeck = book.subscribe(check);
    return () => {
      stopSheets();
      stopDeck();
    };
  }, [book]);
}
