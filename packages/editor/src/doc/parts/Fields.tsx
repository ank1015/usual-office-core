import type { Doc, DocObject, Paragraph } from '@usual-office/core/docs';
import { createContext, type CSSProperties, type ContextType, useContext } from 'react';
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

// A paragraph from the engine is never changed in place: each edit reads new objects. Shared by
// every editor on the page: kept by the paragraph, which is content.
const paragraphJson = new WeakMap<Paragraph, string>();
/** The paragraph as JSON, made once per paragraph object. */
export function jsonOf(p: Paragraph) {
  let json = paragraphJson.get(p);
  if (json === undefined) paragraphJson.set(p, (json = JSON.stringify(p)));
  return json;
}

type FieldLabel = { text: string | number | undefined; noteName?: string };
export type FieldLabels = Record<number, FieldLabel>;

/** A repeated header or table row resolves fields on each page where it appears. */
export function fieldLabels(
  p: Paragraph,
  body: DocIndex,
  layout: PageLayout | undefined,
  pages: number,
  page?: number,
) {
  let labels: FieldLabels | undefined;
  let at = 0;
  for (const run of p.runs ?? []) {
    const object = run.object;
    if (object?.kind === 'page' || object?.kind === 'pages' || object?.kind === 'sectionPages') {
      const number = page ?? (layout ? pageOf(layout.pieces, { paragraph: p.id, at }) : 0);
      (labels ??= {})[at] = { text: pageField(object.kind, body.doc, layout, pages, number, p.id) };
    }
    if (object?.kind === 'note') {
      const note = partsOf(body).notes.get(object.note);
      if (note) {
        const text = noteLabel(note, body, layout?.pieces);
        (labels ??= {})[at] = { text, noteName: noteName(note, String(text ?? '')) };
      }
    }
    at += run.text.length;
  }
  return labels;
}

export function paragraphLayoutKey(p: Paragraph, body: DocIndex, layout: PageLayout) {
  const labels = fieldLabels(p, body, layout, layout.pages);
  return jsonOf(p) + (labels ? JSON.stringify(labels) : '');
}

export const DocumentFields = createContext<{
  body: DocIndex;
  styles?: import('../model.ts').Styles;
  pages: number;
  layout?: PageLayout;
  commands?: PartCommands;
} | null>(null);
export type Fields = ContextType<typeof DocumentFields>;
export const NoteCommands = createContext<PartCommands | undefined>(undefined);
export const FieldPage = createContext(0);

/** The visible field may have several digits. Its place in the engine is one character. */
export function Field({
  object,
  at,
  display,
  style,
}: {
  object: DocObject;
  at: number;
  display: FieldLabel | undefined;
  style: CSSProperties;
}) {
  const commands = useContext(NoteCommands);
  const label =
    object.kind === 'reference' || object.kind === 'sequence' ? object.value : display?.text;
  return (
    <span
      data-at={at}
      data-field=""
      data-doc-object={object.kind}
      contentEditable={false}
      style={style}
      className={display?.noteName ? 'doc-note-mark' : undefined}
      aria-label={display?.noteName}
      onClick={
        object.kind === 'note' && display?.noteName && commands
          ? (e) => {
              e.preventDefault();
              commands.toNote(object.note);
            }
          : undefined
      }
    >
      {label ?? '\uFFFC'}
    </span>
  );
}
