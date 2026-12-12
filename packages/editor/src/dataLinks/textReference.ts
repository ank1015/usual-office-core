// A link's text form (LINK-REF-002) as a reference in this workbook: `Summary!B4:D20`,
// `'Cost plan'!B4`, `Summary#Totals`, `'Q3 report'#Revenue summary`. Names are looked up when it
// is read; the reference then holds IDs, so it follows a renamed sheet as a link does.

import type { LinkReference } from '@usual-office/core/links';

import { resolver } from './resolver.ts';
import { parseSheetAddress, partName, rangeAddress } from './sheetSources.ts';
import { parseShown } from './sources.ts';

export type TextReferenceCode = 'invalid_reference' | 'missingFile' | 'missingAddress';

/** Text that names no place in this workbook, with LINK-ERROR-001's code (or invalid text). */
export class TextReferenceError extends Error {
  readonly code: TextReferenceCode;
  constructor(code: TextReferenceCode, message: string) {
    super(message);
    this.code = code;
  }
}

/** A tab the text may name. */
type Tab = { id: string; name: string; kind?: string | undefined };

export const TEXT_FORM_HINT = "Enter Notes#Bookmark, 'Document name'#Bookmark or Summary!B4:D20.";

/** The reference `text` names among `tabs` of the workbook `book`. */
export async function referenceFromText(
  text: string,
  book: string,
  tabs: readonly Tab[],
): Promise<LinkReference> {
  const typed = text.trim();
  const named = (name: string) => tabs.find((t) => t.name.toLowerCase() === name.toLowerCase());
  const cells = typed ? parseSheetAddress(typed) : undefined;
  if (cells) {
    const sheet = named(cells.name);
    if (!sheet || sheet.kind !== 'sheet')
      throw new TextReferenceError('missingFile', `${cells.name} is not in this workbook.`);
    return {
      file: book,
      part: sheet.id,
      at: { range: rangeAddress(cells.range) },
      shown: `${partName(sheet.name)}!${rangeAddress(cells.range)}`,
    };
  }
  const parsed = typed ? parseShown(typed) : undefined;
  if (!parsed) throw new TextReferenceError('invalid_reference', TEXT_FORM_HINT);
  const tab = named(parsed.name);
  if (!tab) throw new TextReferenceError('missingFile', `${parsed.name} is not in this workbook.`);
  const place = (await resolver.list(tab.id)).find(
    (p) => p.name.toLowerCase() === parsed.place.toLowerCase(),
  );
  if (!place)
    throw new TextReferenceError('missingAddress', `${parsed.place} is no longer in ${tab.name}.`);
  return resolver.anchor(tab.id, place.id);
}
