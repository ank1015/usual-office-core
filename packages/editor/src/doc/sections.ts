import type {
  Doc,
  DocPage,
  DocPart,
  Op,
  SectionStart,
  MarginVariant,
  PageNumberFormat,
} from '@usual-office/core/docs';

import { readingOrder } from './table/grid.ts';

export const breakNames: Record<SectionStart, string> = {
  nextPage: 'Next Page',
  continuous: 'Continuous',
  evenPage: 'Even Page',
  oddPage: 'Odd Page',
};
export type Section = { end?: string; page: DocPage };
export type SectionLayout = {
  sheets: { section: number; top: number }[];
  starts: number[];
  counts: number[];
};
function indexSections(doc: Doc) {
  const sections: Section[] = [];
  const byParagraph = new Map<string, number>();
  for (const block of doc.blocks) {
    byParagraph.set(block.id, sections.length);
    if (block.kind === 'table')
      for (const p of readingOrder([block])) byParagraph.set(p.id, sections.length);
    if (block.kind === 'paragraph' && block.sectionEnd)
      sections.push({ end: block.id, page: block.sectionEnd });
  }
  sections.push({ page: doc.page });
  return { sections, byParagraph };
}
// Shared by every editor on the page: kept by document, which is content.
const cache = new WeakMap<Doc, ReturnType<typeof indexSections>>();
function indexed(doc: Doc) {
  let result = cache.get(doc);
  if (!result) {
    result = indexSections(doc);
    cache.set(doc, result);
  }
  return result;
}
export const sectionsOf = (doc: Doc) => indexed(doc).sections;
export const bodySection = (doc: Doc, id: string | undefined) =>
  id === undefined ? undefined : indexed(doc).byParagraph.get(id);
export const sectionOf = (doc: Doc, id: string | undefined) =>
  bodySection(doc, id) ?? sectionsOf(doc).length - 1;
export function pageOfParagraph(doc: Doc, id: string | undefined) {
  return sectionsOf(doc)[sectionOf(doc, id)]?.page ?? doc.page;
}
export function sectionEdit(section: Section, page: DocPage): Op {
  return section.end
    ? { type: 'setParagraph', paragraph: section.end, settings: { sectionEnd: page } }
    : { type: 'setDocPage', section: page.section ?? null };
}
export function variantOf(page: DocPage, first: boolean, number: number): MarginVariant {
  if (first && page.section?.differentFirst) return 'first';
  return page.section?.differentEven && number % 2 === 0 ? 'even' : 'default';
}
export function marginOf(
  doc: Doc,
  sections: Section[],
  index: number,
  part: DocPart,
  variant: MarginVariant,
) {
  for (let i = index; i >= 0; i--) {
    const story = sections[i]?.page.section?.stories?.find(
      (s) => s.part === part && s.variant === variant,
    );
    if (story) return { owner: i, paragraphs: story.paragraphs, story };
  }
  return { owner: 0, paragraphs: variant === 'default' ? (doc[part] ?? []) : [] };
}
export function pageNumber(sections: Section[], starts: number[], section: number, page: number) {
  let offset = 1;
  for (let i = 0; i <= section; i++) {
    const start = sections[i]?.page.section?.numberStart;
    if (start !== undefined) offset = start - (starts[i] ?? 0);
  }
  return page + offset;
}
export function formattedNumber(number: number, format?: PageNumberFormat) {
  if (!format || format === 'decimal' || number < 1) return String(number);
  let value = '';
  if (format === 'lowerLetter' || format === 'upperLetter') {
    value = String.fromCharCode(65 + ((number - 1) % 26)).repeat(
      Math.min(1024, Math.ceil(number / 26)),
    );
  } else {
    if (number > 3999) return String(number);
    for (const [n, letters] of [
      [1000, 'M'],
      [900, 'CM'],
      [500, 'D'],
      [400, 'CD'],
      [100, 'C'],
      [90, 'XC'],
      [50, 'L'],
      [40, 'XL'],
      [10, 'X'],
      [9, 'IX'],
      [5, 'V'],
      [4, 'IV'],
      [1, 'I'],
    ] as const) {
      while (number >= n) {
        value += letters;
        number -= n;
      }
    }
  }
  return format.startsWith('lower') ? value.toLowerCase() : value;
}
