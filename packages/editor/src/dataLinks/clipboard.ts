import type { LinkState, LinkReference } from '@usual-office/core/links';
import { docStateOf } from '../doc/docState.ts';
import { currentEditor } from '../host.tsx';
export const linkMime = 'application/x-usual-office-link';
/** A link copied in `workbook`: by default that of the editor the person works in. */
export function clipboardLink(
  html: string | undefined,
  workbook = docStateOf(currentEditor()).view().workbook,
): LinkState | undefined {
  return clipboardLinkOf(html, workbook);
}
/** A link copied (Copy Link) in the workbook `book`, from the clipboard's HTML. */
export function clipboardLinkOf(
  html: string | undefined,
  book: string | undefined,
): LinkState | undefined {
  if (!html?.includes('data-usual-office-link')) return;
  const raw = new DOMParser()
    .parseFromString(html, 'text/html')
    .querySelector<HTMLElement>('[data-usual-office-link]')?.dataset['usualOfficeLink'];
  try {
    const state = JSON.parse(raw ?? 'null') as LinkState | null;
    if (
      state &&
      state.link?.file === book &&
      typeof state.link?.part === 'string' &&
      typeof state.link.shown === 'string' &&
      state.link.at &&
      'anchor' in state.link.at
    )
      return state;
  } catch {
    /* Clipboard managers can truncate HTML. */
  }
  return undefined;
}
/** The attribute of copied cells' HTML that holds their reference (LINK-SHEET-001). */
export const referenceAttribute = 'data-usual-office-reference';
/** The reference copied cells carry in their HTML, when copied in `workbook`. */
export function clipboardReference(
  html: string | undefined,
  workbook: string | undefined,
): LinkReference | undefined {
  if (!html?.includes(referenceAttribute)) return;
  const raw = new DOMParser()
    .parseFromString(html, 'text/html')
    .querySelector<HTMLElement>(`[${referenceAttribute}]`)
    ?.getAttribute(referenceAttribute);
  return raw ? parseReference(raw, workbook) : undefined;
}
/** A reference copied in `workbook`, from its JSON. */
export function parseReference(
  raw: string,
  workbook: string | undefined,
): LinkReference | undefined {
  try {
    const value: unknown = JSON.parse(raw);
    if (
      value &&
      typeof value === 'object' &&
      'file' in value &&
      value.file === workbook &&
      typeof value.file === 'string' &&
      'part' in value &&
      typeof value.part === 'string' &&
      'at' in value &&
      value.at &&
      typeof value.at === 'object' &&
      'shown' in value &&
      typeof value.shown === 'string'
    ) {
      // A document's anchor, or (copied from a sheet) cells, anchored when pasted as a link.
      const at =
        'anchor' in value.at && typeof value.at.anchor === 'string'
          ? { anchor: value.at.anchor }
          : 'range' in value.at && typeof value.at.range === 'string'
            ? { range: value.at.range }
            : undefined;
      if (at) return { file: value.file, part: value.part, at, shown: value.shown };
    }
  } catch {
    /* Other apps may supply a different representation. */
  }
  return undefined;
}
