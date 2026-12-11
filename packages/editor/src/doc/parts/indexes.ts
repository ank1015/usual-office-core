import type { DocNote, DocPart } from '@usual-office/core/docs';
import { DocIndex, type Place } from '../model.ts';

import { bodySection, formattedNumber, sectionsOf } from '../sections.ts';

export type Part = { margin: DocPart } | { note: DocNote } | { box: string; host: Place };
export type Surface = { part: Part; index: DocIndex };

function collect(body: DocIndex) {
  const byParagraph = new Map<string, Surface>();
  const notes = new Map((body.doc.notes ?? []).map((note) => [note.id, note]));
  const references = new Map<string, Place>();
  for (const part of ['header', 'footer'] as const) {
    const index = new DocIndex(body.doc, body.doc[part] ?? [], part);
    for (const p of index.paragraphs) byParagraph.set(p.id, { part: { margin: part }, index });
  }
  for (const { page } of sectionsOf(body.doc))
    for (const story of page.section?.stories ?? []) {
      const index = new DocIndex(body.doc, story.paragraphs, story.id);
      for (const p of story.paragraphs)
        byParagraph.set(p.id, { part: { margin: story.part }, index });
    }
  for (const note of notes.values()) {
    const index = new DocIndex(body.doc, note.paragraphs, note.id);
    for (const p of index.paragraphs) byParagraph.set(p.id, { part: { note }, index });
  }
  const boxes = [];
  const owners = [
    ...body.paragraphs,
    ...new Set(
      Array.from(byParagraph.values(), (s) => s.index).flatMap((index) => index.paragraphs),
    ),
  ];
  for (const p of owners) {
    let at = 0;
    for (const run of p.runs ?? []) {
      if (run.object?.kind === 'shape' && run.object.story) {
        const story = run.object.story;
        const index = new DocIndex(body.doc, story.paragraphs, story.id);
        for (const inner of story.paragraphs)
          byParagraph.set(inner.id, {
            index,
            part: { box: story.id, host: { paragraph: p.id, at } },
          });
        boxes.push(...story.paragraphs);
      }
      at += run.text.length;
    }
  }
  if (notes.size) {
    for (const p of body.paragraphs) {
      let at = 0;
      for (const run of p.runs ?? []) {
        if (run.object?.kind === 'note') references.set(run.object.note, { paragraph: p.id, at });
        at += run.text.length;
      }
    }
  }
  return { byParagraph, notes, references, boxes };
}

// Shared by every editor on the page: kept by index, which is content.
const cached = new WeakMap<DocIndex, ReturnType<typeof collect>>();

export function partsOf(body: DocIndex) {
  let parts = cached.get(body);
  if (!parts) {
    parts = collect(body);
    cached.set(body, parts);
  }
  return parts;
}

export function surfaceAt(body: DocIndex | undefined, paragraph: string | undefined) {
  return body && paragraph ? partsOf(body).byParagraph.get(paragraph) : undefined;
}

export function endnoteGroups(body: DocIndex) {
  const parts = partsOf(body),
    groups = new Map<number, DocNote[]>();
  for (const [id, place] of parts.references) {
    const note = parts.notes.get(id);
    if (note?.kind !== 'end') continue;
    const section =
      body.doc.endnoteOptions?.placement === 'sectEnd'
        ? (bodySection(body.doc, place.paragraph) ?? 0)
        : sectionsOf(body.doc).length - 1;
    const group = groups.get(section) ?? [];
    group.push(note);
    groups.set(section, group);
  }
  return groups;
}

export const endnoteRule = (section: number) => JSON.stringify(['endnote separator', section]);

export function noteLabel(
  note: DocNote,
  body: DocIndex,
  pieces: import('../Piece.tsx').Pieces | undefined,
) {
  const options = note.kind === 'foot' ? body.doc.footnoteOptions : body.doc.endnoteOptions;
  if (!pieces || options?.restart !== 'eachPage') return note.label;
  const parts = partsOf(body);
  const counts = new Map<number, number>();
  for (const [id, place] of parts.references) {
    if (parts.notes.get(id)?.kind !== note.kind) continue;
    const page = pieces.get(place.paragraph)?.findLast((p) => p.from <= place.at)?.page ?? 0;
    const n = counts.get(page) ?? options.start;
    if (id === note.id)
      return options.format === 'symbol'
        ? n > 3999
          ? String(n)
          : (['*', '†', '‡', '§', '‖', '¶'][(n - 1) % 6] ?? '*').repeat(Math.ceil(n / 6))
        : formattedNumber(n, options.format);
    counts.set(page, n + 1);
  }
  return note.label;
}
export function noteName(note: DocNote, label = note.label) {
  return (note.kind === 'foot' ? 'Footnote ' : 'Endnote ') + (label ?? '');
}

/** Undo can return the caret to a different part than the one currently open. */
// Shared by every editor on the page: kept by index, which is content.
const allIndexes = new WeakMap<DocIndex, DocIndex>();
export function allParagraphs(body: DocIndex) {
  const previous = allIndexes.get(body);
  if (previous) return previous;
  const other = [
    ...partsOf(body).boxes,
    ...sectionsOf(body.doc).flatMap(
      (s) => s.page.section?.stories?.flatMap((story) => story.paragraphs) ?? [],
    ),
    ...(body.doc.header ?? []),
    ...(body.doc.footer ?? []),
    ...(body.doc.notes ?? []).flatMap((note) => note.paragraphs),
  ];
  const index = other.length ? new DocIndex(body.doc, [...body.paragraphs, ...other]) : body;
  allIndexes.set(body, index);
  return index;
}
