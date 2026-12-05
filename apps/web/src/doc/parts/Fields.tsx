import type { DocObject, Paragraph } from '@usual-office/core';
import { createContext, type CSSProperties, useContext } from 'react';
import { noteName, partsOf } from './indexes.ts';
import { type DocIndex } from '../model.ts';
import type { PartCommands } from './commands.ts';

import { cellLayoutKey, type CellValues } from '../insert/cellValues.ts';
import { pageOf, type PageLayout } from '../Piece.tsx';

/** Both drawing and measurement use the values of fields as displayed on this layout. */
export function paragraphLayoutKey(
  p: Paragraph,
  body: DocIndex,
  layout: PageLayout,
  values?: CellValues,
) {
  const labels: (string | number)[] = [];
  let at = 0;
  for (const run of p.runs ?? []) {
    const object = run.object;
    if (object?.kind === 'page') labels.push(pageOf(layout.pieces, { paragraph: p.id, at }) + 1);
    if (object?.kind === 'pages') labels.push(layout.pages);
    if (object?.kind === 'note') labels.push(partsOf(body).notes.get(object.note)?.label ?? '');
    at += run.text.length;
  }
  return (
    JSON.stringify(p) + cellLayoutKey(p, values) + (labels.length ? JSON.stringify(labels) : '')
  );
}

export const DocumentFields = createContext<{
  body: DocIndex;
  pages: number;
  commands?: PartCommands;
} | null>(null);
export const FieldPage = createContext(0);

/** The visible field may have several digits. Its place in the engine is one character. */
export function Field({
  object,
  at,
  style,
}: {
  object: DocObject;
  at: number;
  style: CSSProperties;
}) {
  const doc = useContext(DocumentFields);
  const page = useContext(FieldPage);
  const note = object.kind === 'note' && doc ? partsOf(doc.body).notes.get(object.note) : undefined;
  const label =
    object.kind === 'page' ? page + 1 : object.kind === 'pages' ? doc?.pages : note?.label;
  return (
    <span
      data-at={at}
      data-field=""
      data-doc-object={object.kind}
      contentEditable={false}
      style={style}
      className={note ? 'doc-note-mark' : undefined}
      aria-label={note && noteName(note)}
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
