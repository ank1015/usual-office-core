import type { DocNote, DocPart } from '@usual-office/core';
import { DocIndex, type Place } from '../model.ts';

import { sectionsOf } from '../sections.ts';

export type Part = { margin: DocPart } | { note: DocNote };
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
  if (notes.size) {
    for (const p of body.paragraphs) {
      let at = 0;
      for (const run of p.runs ?? []) {
        if (run.object?.kind === 'note') references.set(run.object.note, { paragraph: p.id, at });
        at += run.text.length;
      }
    }
  }
  return { byParagraph, notes, references };
}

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

export function noteName(note: DocNote) {
  return (note.kind === 'foot' ? 'Footnote ' : 'Endnote ') + (note.label ?? '');
}

/** Undo can return the caret to a different part than the one currently open. */
export function allParagraphs(body: DocIndex) {
  const other = [
    ...sectionsOf(body.doc).flatMap(
      (s) => s.page.section?.stories?.flatMap((story) => story.paragraphs) ?? [],
    ),
    ...(body.doc.header ?? []),
    ...(body.doc.footer ?? []),
    ...(body.doc.notes ?? []).flatMap((note) => note.paragraphs),
  ];
  return other.length ? new DocIndex(body.doc, [...body.paragraphs, ...other]) : body;
}
