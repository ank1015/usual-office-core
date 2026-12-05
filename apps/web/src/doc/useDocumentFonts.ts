import { useEffect, useRef, useSyncExternalStore } from 'react';
import {
  downloadGoogleFontsWhenUsed,
  requestGoogleFonts,
  subscribeGoogleFonts,
} from '../fonts/googleFonts.ts';
import { type DocIndex, type Styles, styleOf, effectiveMarks } from './model.ts';
import { documentFontRequests } from '../editor/fonts.ts';
import { allParagraphs } from './parts/indexes.ts';

export function useDocumentFonts(index: DocIndex | undefined, styles: Styles, pending?: string) {
  const names = useRef(new Set<string>());
  const enabled = useSyncExternalStore(subscribeGoogleFonts, downloadGoogleFontsWhenUsed);

  useEffect(() => {
    const families = new Set<string>();
    if (index) {
      for (const paragraph of allParagraphs(index).paragraphs) {
        const style = styleOf(styles, paragraph);
        if (paragraph.mark?.font) families.add(paragraph.mark.font);
        if (!paragraph.runs?.length || paragraph.label) families.add(style.font);
        for (const run of paragraph.runs ?? [])
          families.add(effectiveMarks(style, run).font ?? style.font);
      }
    }
    if (pending) families.add(pending);
    names.current = new Set(documentFontRequests(families));
    requestGoogleFonts(names.current);
  }, [index, styles, pending]);

  useEffect(() => {
    if (!enabled) return;
    const retry = () => requestGoogleFonts(names.current, true);
    retry();
    window.addEventListener('online', retry);
    return () => window.removeEventListener('online', retry);
  }, [enabled]);
}
