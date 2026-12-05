import type { Doc, DocObject, Paragraph } from '@usual-office/core';
import { createContext, type CSSProperties, useContext } from 'react';
import { pageNumber, formattedNumber, sectionsOf, bodySection } from '../sections.ts';
import { noteLabel, noteName, partsOf } from './indexes.ts';
import { type DocIndex } from '../model.ts';
import type { PartCommands } from './commands.ts';

import { pageOf, type PageLayout } from '../Piece.tsx';

function pageField(
  kind: 'page' | 'pages' | 'sectionPages',
  doc: Doc,
  layout: PageLayout | undefined,
  total: number,
  page: number,
  paragraph: string,
) {
  if (kind === 'pages') return total;
  const sections = sectionsOf(doc);
  const placement = layout?.sections;
  const section = bodySection(doc, paragraph) ?? placement?.sheets[page]?.section ?? 0;
  if (kind === 'sectionPages') return placement?.counts[section] ?? total;
  return formattedNumber(
    pageNumber(sections, placement?.starts ?? [0], section, page),
    sections[section]?.page.section?.numberFormat,
  );
}

// A paragraph from the engine is never changed in place: each edit reads new objects.
const paragraphJson = new WeakMap<Paragraph, string>();
/** The paragraph as JSON, made once per paragraph object. */
export function jsonOf(p: Paragraph) {
  let json = paragraphJson.get(p);
  if (json === undefined) paragraphJson.set(p, (json = JSON.stringify(p)));
  return json;
}

/** Both drawing and measurement use the values of fields as displayed on this layout. */
export function paragraphLayoutKey(p: Paragraph, body: DocIndex, layout: PageLayout) {
  const labels: (string | number)[] = [];
  let at = 0;
  for (const run of p.runs ?? []) {
    const object = run.object;
    if (object?.kind === 'page' || object?.kind === 'pages' || object?.kind === 'sectionPages')
      labels.push(
        pageField(
          object.kind,
          body.doc,
          layout,
          layout.pages,
          pageOf(layout.pieces, { paragraph: p.id, at }),
          p.id,
        ),
      );
    if (object?.kind === 'note') {
      const note = partsOf(body).notes.get(object.note);
      if (note) labels.push(noteLabel(note, body, layout.pieces) ?? '');
    }
    at += run.text.length;
  }
  return jsonOf(p) + (labels.length ? JSON.stringify(labels) : '');
}

export const DocumentFields = createContext<{
  body: DocIndex;
  styles?: import('../model.ts').Styles;
  pages: number;
  layout?: PageLayout;
  commands?: PartCommands;
} | null>(null);
export const FieldPage = createContext(0);

/** The visible field may have several digits. Its place in the engine is one character. */
export function Field({
  object,
  at,
  paragraph,
  style,
}: {
  object: DocObject;
  at: number;
  paragraph: string;
  style: CSSProperties;
}) {
  const doc = useContext(DocumentFields);
  const page = useContext(FieldPage);
  const note = object.kind === 'note' && doc ? partsOf(doc.body).notes.get(object.note) : undefined;
  const label =
    object.kind === 'reference' || object.kind === 'sequence'
      ? object.value
      : doc && (object.kind === 'page' || object.kind === 'pages' || object.kind === 'sectionPages')
        ? pageField(object.kind, doc.body.doc, doc.layout, doc.pages, page, paragraph)
        : note && doc
          ? noteLabel(note, doc.body, doc.layout?.pieces)
          : undefined;
  return (
    <span
      data-at={at}
      data-field=""
      data-doc-object={object.kind}
      contentEditable={false}
      style={style}
      className={note ? 'doc-note-mark' : undefined}
      aria-label={note && noteName(note, String(label ?? ''))}
      onClick={
        note && doc?.commands
          ? (e) => {
              e.preventDefault();
              doc.commands?.toNote(note.id);
            }
          : undefined
      }
    >
      {label ?? '\uFFFC'}
    </span>
  );
}
