import type { Paragraph } from '@usual-office/core';
import { breakNames, sectionsOf } from '../sections.ts';
import { columnStyle } from '../columns.ts';
import { useContext } from 'react';

import { collapsed, type DocSelection, lengthOf, type Styles, styleOf } from '../model.ts';
import { type PageLayout, Piece, piecesOf } from '../Piece.tsx';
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
  if (
    (paragraph.sectionEnd || paragraph.pageBreakAfter) &&
    fields &&
    layout &&
    printPage === undefined
  ) {
    const sections = sectionsOf(fields.body.doc);
    const next = sections[sections.findIndex((s) => s.end === paragraph.id) + 1];
    const last = pieces.at(-1);
    const sectionLabel = paragraph.sectionEnd
      ? 'Section Break (' + breakNames[next?.page.section?.start ?? 'nextPage'] + ')'
      : 'Page Break';
    return (
      <>
        {lines}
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
              fields.commands?.deleteBreak(
                paragraph.id,
                paragraph.sectionEnd ? 'sectionEnd' : 'pageBreakAfter',
              );
            }
          }}
        />
      </>
    );
  }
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
