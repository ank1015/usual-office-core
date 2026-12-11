import type { Paragraph } from '@usual-office/core/docs';
import { useEffect, useRef, useSyncExternalStore } from 'react';
import {
  downloadGoogleFontsWhenUsed,
  requestGoogleFonts,
  subscribeGoogleFonts,
} from '../fonts/googleFonts.ts';
import { type DocIndex, type Styles, styleOf, effectiveMarks } from './model.ts';
import { documentFontRequests } from '../editor/fonts.ts';
import { allParagraphs } from './parts/indexes.ts';

// Shared by every editor on the page: kept by paragraph, which is content.
const paragraphFontsCache = new WeakMap<
  Paragraph,
  { styles: Styles; families: readonly string[] }
>();

function fontsOfParagraph(paragraph: Paragraph, styles: Styles): readonly string[] {
  const cached = paragraphFontsCache.get(paragraph);
  if (cached && cached.styles === styles) return cached.families;
  const families = new Set<string>();
  const style = styleOf(styles, paragraph);
  if (paragraph.mark?.font) families.add(paragraph.mark.font);
  if (!paragraph.runs?.length || paragraph.label) families.add(style.font);
  for (const run of paragraph.runs ?? [])
    families.add(effectiveMarks(style, run).font ?? style.font);
  const list = [...families];
  paragraphFontsCache.set(paragraph, { styles, families: list });
  return list;
}

export function useDocumentFonts(index: DocIndex | undefined, styles: Styles, pending?: string) {
  const names = useRef(new Set<string>());
  const initialized = useRef(false);
  const enabled = useSyncExternalStore(subscribeGoogleFonts, downloadGoogleFontsWhenUsed);

  // Pending font choice (e.g. picking a font from the ribbon) loads immediately without
  // scanning the entire document.
  useEffect(() => {
    if (!pending) return;
    const requested = documentFontRequests([pending]);
    let added = false;
    for (const name of requested) {
      if (!names.current.has(name)) {
        names.current.add(name);
        added = true;
      }
    }
    if (added) requestGoogleFonts(requested);
  }, [pending]);

  // Initial document scan runs immediately; subsequent edits debounce the scan so typing
  // never walks every paragraph synchronously on every keystroke.
  useEffect(() => {
    const scan = () => {
      const families = new Set<string>();
      if (index) {
        for (const paragraph of allParagraphs(index).paragraphs) {
          for (const family of fontsOfParagraph(paragraph, styles)) families.add(family);
        }
      }
      if (pending) families.add(pending);
      names.current = new Set(documentFontRequests(families));
      requestGoogleFonts(names.current);
    };
    if (!initialized.current) {
      initialized.current = true;
      scan();
      return;
    }
    const timer = setTimeout(scan, 250);
    return () => clearTimeout(timer);
  }, [index, styles, pending]);

  useEffect(() => {
    if (!enabled) return;
    const retry = () => requestGoogleFonts(names.current, true);
    retry();
    window.addEventListener('online', retry);
    return () => window.removeEventListener('online', retry);
  }, [enabled]);
}
