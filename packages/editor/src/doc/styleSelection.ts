import type { DocStyle, Paragraph } from '@usual-office/core/docs';
import { useMemo } from 'react';
import { useDocView, type DocView, type DocState } from './docState.ts';
import { type DocIndex, type DocSelection, type Styles, lengthOf, runsIn } from './model.ts';
import { allParagraphs } from './parts/indexes.ts';

const recommended = [
  'Normal',
  'No Spacing',
  'Heading 1',
  'Heading 2',
  'Heading 3',
  'Title',
  'Subtitle',
  'Quote',
  'Intense Quote',
  'Emphasis',
  'Strong',
  'Subtle Emphasis',
  'Intense Emphasis',
  'Book Title',
];
const rank = (s: DocStyle) =>
  recommended.includes(s.name) ? recommended.indexOf(s.name) : recommended.length;

export type StyleFilter = 'Recommended' | 'In use' | 'All styles';
export function listedStyles(
  styles: readonly DocStyle[],
  body: DocIndex | undefined,
  filter: StyleFilter,
) {
  if (filter === 'All styles') return styles;
  const used = new Set<string>();
  if (body)
    for (const p of allParagraphs(body).paragraphs) {
      used.add(p.style);
      if (p.mark?.characterStyle) used.add(p.mark.characterStyle);
      for (const r of p.runs ?? []) {
        if (r.link) used.add('Hyperlink');
        if (r.characterStyle) used.add(r.characterStyle);
        if (r.object?.kind === 'note') {
          const id = r.object.note;
          const note = body.doc.notes?.find((n) => n.id === id);
          if (note) used.add(note.kind === 'foot' ? 'Footnote Reference' : 'Endnote Reference');
        }
      }
    }
  const listed = styles.filter(
    (s) =>
      used.has(s.name) ||
      (filter === 'Recommended' &&
        (s.recommended ?? (!body?.doc.styles?.[s.name] && recommended.includes(s.name)))),
  );
  return listed.toSorted((a, b) => rank(a) - rank(b));
}
// Preserve snapshot identity across text edits which leave the displayed list intact.
function selectListedStyles(filter: StyleFilter) {
  let previousBody: DocIndex | undefined;
  let previousStyles: readonly DocStyle[] | undefined;
  let listed: readonly DocStyle[] = [];
  return (view: DocView) => {
    if (view.body !== previousBody || view.styles !== previousStyles) {
      previousBody = view.body;
      previousStyles = view.styles;
      const next = listedStyles(view.styles, view.body, filter);
      if (next.length !== listed.length || next.some((s, i) => s !== listed[i])) listed = next;
    }
    return listed;
  };
}
export function useListedStyles(filter: StyleFilter) {
  const select = useMemo(() => selectListedStyles(filter), [filter]);
  return useDocView(select);
}
export function showStylePreview(key: string, active: boolean, docState: DocState) {
  if (active || docState.view().previewStyle === key)
    docState.set({ previewStyle: active ? key : undefined });
}
export function previewParagraphs(
  index: DocIndex | undefined,
  selection: DocSelection | undefined,
  styles: Styles,
  key: string | undefined,
) {
  if (!key || !selection || !index) return;
  const preview = new Map<string, Paragraph>();
  for (const { paragraph: p, from, to } of index.pieces(selection)) {
    if (!styles.get(key)?.character) preview.set(p.id, { ...p, style: key });
    else if (from < to) {
      const slice = (a: number, b: number, characterStyle?: string) =>
        runsIn(p, a, b).map((r) => ({
          text: r.text,
          ...r.marks,
          ...(characterStyle && { characterStyle }),
        }));
      preview.set(p.id, {
        ...p,
        runs: [...slice(0, from), ...slice(from, to, key), ...slice(to, lengthOf(p))],
      });
    }
  }
  return preview;
}
