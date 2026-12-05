import type { Paragraph } from '@usual-office/core';
import { columnStyle } from '../columns.ts';
import { useContext } from 'react';
import { cellLayoutKey, type CellValues } from '../insert/cellValues.ts';
import { collapsed, type DocSelection, lengthOf, type Styles, styleOf } from '../model.ts';
import { type PageLayout, Piece, piecesOf } from '../Piece.tsx';
import { FieldPage, DocumentFields, paragraphLayoutKey } from './Fields.tsx';

export function ParagraphPieces({
  paragraph,
  cellValues,
  selected,
  styles,
  layout,
  page = 0,
  again = 0,
  printPage,
}: {
  paragraph: Paragraph;
  cellValues: CellValues;
  selected?: DocSelection | undefined;
  styles: Styles;
  layout?: PageLayout | undefined;
  page?: number;
  again?: number;
  printPage?: number;
}) {
  const fields = useContext(DocumentFields);
  const json =
    fields && layout
      ? paragraphLayoutKey(paragraph, fields.body, layout, cellValues)
      : JSON.stringify(paragraph) + cellLayoutKey(paragraph, cellValues);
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
          cellValues={cellValues}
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
  if (!label || printPage !== undefined) return lines;
  const first = pieces[0];
  return (
    <>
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
      {lines}
    </>
  );
}
