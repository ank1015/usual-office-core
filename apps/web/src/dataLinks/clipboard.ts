import type { LinkState, LinkReference } from '@usual-office/core';
import { docView } from '../doc/docState.ts';
export const linkMime = 'application/x-usual-office-link';
export function clipboardLink(html: string | undefined): LinkState | undefined {
  if (!html?.includes('data-usual-office-link')) return;
  const raw = new DOMParser()
    .parseFromString(html, 'text/html')
    .querySelector<HTMLElement>('[data-usual-office-link]')?.dataset['usualOfficeLink'];
  try {
    const state = JSON.parse(raw ?? 'null') as LinkState | null;
    if (
      state &&
      state.link?.file === docView().workbook &&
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
export function parseReference(raw: string): LinkReference | undefined {
  try {
    const value: unknown = JSON.parse(raw);
    if (
      value &&
      typeof value === 'object' &&
      'file' in value &&
      value.file === docView().workbook &&
      typeof value.file === 'string' &&
      'part' in value &&
      typeof value.part === 'string' &&
      'at' in value &&
      value.at &&
      typeof value.at === 'object' &&
      'anchor' in value.at &&
      typeof value.at.anchor === 'string' &&
      'shown' in value &&
      typeof value.shown === 'string'
    )
      return {
        file: value.file,
        part: value.part,
        at: { anchor: value.at.anchor },
        shown: value.shown,
      };
  } catch {
    /* Other apps may supply a different representation. */
  }
  return undefined;
}
