import type { Paragraph } from '@usual-office/core';
import { breakNames, sectionsOf } from '../sections.ts';
import { columnStyle } from '../columns.ts';
import { createContext, useContext } from 'react';

import { collapsed, type DocSelection, lengthOf, type Styles, styleOf } from '../model.ts';
import { type PageLayout, Piece, piecesOf, FormattingMarks } from '../Piece.tsx';
import { FieldPage, DocumentFields, paragraphLayoutKey } from './Fields.tsx';

export const StylePreview = createContext<ReadonlyMap<string, Paragraph> | undefined>(undefined);

export function ParagraphPieces({
  paragraph,

  selected,
  styles,
  layout,
  page = 0,
  again = 0,
  printPage,
}: {
  paragraph: Paragraph;

  selected?: DocSelection | undefined;
  styles: Styles;
  layout?: PageLayout | undefined;
  page?: number;
  again?: number;
  printPage?: number;
}) {
  paragraph = useContext(StylePreview)?.get(paragraph.id) ?? paragraph;
  const fields = useContext(DocumentFields);
  const showMarks = useContext(FormattingMarks);
  const json =
    fields && layout
      ? paragraphLayoutKey(paragraph, fields.body, layout)
      : JSON.stringify(paragraph);
  const pieces = layout
    ? piecesOf(paragraph, layout, json)
    : [{ from: 0, to: lengthOf(paragraph), first: true, last: true, page, margin: 0 }];
  const lines = pieces
    .filter((piece) => printPage === undefined || piece.page === printPage)
    .map((piece) => (
      <FieldPage key={piece.from + ':' + again} value={piece.page}>
        <Piece
          paragraph={paragraph}
          style={styleOf(styles, paragraph)}
          json={json}
          cellCaret={
            selected?.focus.paragraph === paragraph.id && collapsed(selected)
              ? selected.focus.at
              : undefined
          }
          {...piece}
          margin={printPage === undefined ? piece.margin : 0}
        />
      </FieldPage>
    ));
  const label = paragraph.pageBreakBefore
    ? 'Page Break'
    : paragraph.columnBreakBefore
      ? 'Column Break'
      : undefined;
  if (!showMarks || printPage !== undefined) return lines;
  const section = paragraph.sectionEnd || paragraph.sectionBreakAfter;
  const after = section || paragraph.pageBreakAfter;
  if (!label && !after) return lines;
  const sections = paragraph.sectionEnd && fields ? sectionsOf(fields.body.doc) : [];
  const next = sections[sections.findIndex((s) => s.end === paragraph.id) + 1];
  const start = paragraph.sectionEnd ? (next?.page.section?.start ?? 'nextPage') : 'continuous';
  const sectionLabel = section ? 'Section Break (' + breakNames[start] + ')' : 'Page Break';
  const last = pieces.at(-1);
  const first = pieces[0];
  return (
    <>
      {label && (
        <span
          className="doc-break-marker"
          role="separator"
          aria-label={label}
          contentEditable={false}
          style={
            first?.column === undefined
              ? { marginTop: first?.margin ?? 0, transform: 'translateY(-100%)' }
              : { ...columnStyle(first), transform: 'translateY(-100%)' }
          }
        />
      )}
      {lines}
      {after ? (
        <span
          role="separator"
          tabIndex={0}
          aria-label={sectionLabel}
          className="doc-break-marker doc-section-break"
          contentEditable={false}
          style={
            last?.column === undefined
              ? undefined
              : columnStyle({ ...last, columnTop: last.endTop ?? last.columnTop })
          }
          onKeyDown={(e) => {
            if (e.key === 'Delete' || e.key === 'Backspace') {
              e.preventDefault();
              e.stopPropagation();
              fields?.commands?.deleteBreak(
                paragraph.id,
                section ? 'sectionEnd' : 'pageBreakAfter',
              );
            }
          }}
        />
      ) : null}
    </>
  );
}
