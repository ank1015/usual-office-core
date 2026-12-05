import type { Paragraph } from '@usual-office/core';
import { columnStyle } from '../columns.ts';
import { useContext } from 'react';

import { collapsed, type DocSelection, lengthOf, type Styles, styleOf } from '../model.ts';
import { type PageLayout, Piece, piecesOf, FormattingMarks } from '../Piece.tsx';
import { FieldPage, DocumentFields, paragraphLayoutKey } from './Fields.tsx';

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
  // A section property belongs to its ending paragraph mark.
  const sectionEnd = 'sectionEnd' in paragraph && paragraph.sectionEnd;
  if (!label && !sectionEnd) return lines;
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
              ? undefined
              : { ...columnStyle(first), transform: 'translateY(-100%)' }
          }
        />
      )}
      {lines}
      {sectionEnd ? (
        <span
          className="doc-break-marker doc-section-mark"
          role="separator"
          aria-label="Section Break"
          contentEditable={false}
        />
      ) : null}
    </>
  );
}
