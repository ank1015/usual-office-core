import type { DocPlace } from '@usual-office/core/docs';

import { type DocIndex, textOf } from './model.ts';

export function documentHeadings(index: DocIndex | undefined) {
  return (index?.paragraphs ?? []).flatMap((paragraph) => {
    const seen = new Set<string>();
    let key: string | undefined = paragraph.style;
    let level: number | undefined;
    while (key && !seen.has(key)) {
      seen.add(key);
      const def: import('@usual-office/core/docs').NamedStyle | undefined =
        index?.doc.styles?.[key];
      if (def?.outlineLevel !== undefined) {
        if (def.outlineLevel < 9) level = def.outlineLevel + 1;
        break;
      }
      const heading = /^Heading ([1-9])$/.exec(key);
      if (heading) {
        level = Number(heading[1]);
        break;
      }
      key = def?.basedOn;
    }
    if (level === undefined) return [];
    return [{ paragraph: paragraph.id, level, text: textOf(paragraph) || 'Untitled heading' }];
  });
}

export type OutlineItem =
  | { kind: 'heading'; paragraph: string; level: number; text: string }
  | { kind: 'bookmark'; id: string; name: string; from: DocPlace; to: DocPlace };

/**
 * What the Navigation pane's Headings lists, as Word's: the headings, and the bookmarks among
 * them where they start (Word's hidden ones, `_Toc…` and `_Ref…`, left out).
 */
export function documentOutline(index: DocIndex | undefined): OutlineItem[] {
  const headings = new Map(documentHeadings(index).map((h) => [h.paragraph, h]));
  const marks = new Map<string, OutlineItem[]>();
  for (const b of index?.doc.bookmarks ?? []) {
    if (b.range.deleted || b.name.startsWith('_')) continue;
    const at = marks.get(b.range.from.paragraph) ?? [];
    at.push({ kind: 'bookmark', id: b.id, name: b.name, from: b.range.from, to: b.range.to });
    marks.set(b.range.from.paragraph, at);
  }
  return (index?.paragraphs ?? []).flatMap((paragraph): OutlineItem[] => {
    const heading = headings.get(paragraph.id);
    const here = (marks.get(paragraph.id) ?? []).toSorted(
      (a, b) => (a.kind === 'bookmark' ? a.from.at : 0) - (b.kind === 'bookmark' ? b.from.at : 0),
    );
    return heading ? [{ kind: 'heading', ...heading }, ...here] : here;
  });
}
