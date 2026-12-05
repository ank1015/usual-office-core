import type { Paragraph } from '@usual-office/core';
import { breakNames, sectionsOf } from '../sections.ts';
import { columnStyle } from '../columns.ts';
import { type ContextType, createContext, memo, useContext } from 'react';

import { collapsed, type DocSelection, lengthOf, type Styles, styleOf } from '../model.ts';
import {
  type PageLayout,
  ParagraphText,
  piecesOf,
  pieceInputs,
  FormattingMarks,
} from '../Piece.tsx';
import {
  fieldLabels,
  FieldPage,
  type DocumentFields,
  jsonOf,
  paragraphLayoutKey,
} from './Fields.tsx';
import { surfaceAt } from './indexes.ts';

export const StylePreview = createContext<ReadonlyMap<string, Paragraph> | undefined>(undefined);

type Fields = ContextType<typeof DocumentFields>;
export type ParagraphPiecesProps = {
  paragraph: Paragraph;
  /** The document's fields, as its `DocumentFields` provides them: passed, not read from the
   * context, so that an edit elsewhere does not draw this paragraph again. */
  fields?: Fields;
  selected?: DocSelection | undefined;
  styles: Styles;
  layout?: PageLayout | undefined;
  page?: number;
  again?: number;
  printPage?: number;
};

/** Where the caret is drawn by the page tree itself: after a paragraph's last line break. */
function caretIn({ selected, paragraph }: ParagraphPiecesProps) {
  return selected?.focus.paragraph === paragraph.id && collapsed(selected)
    ? selected.focus.at
    : undefined;
}

// Each edit reads a new document, so every paragraph's props are new objects. What they draw
// is listed once per props object (React keeps the props it last compared) and compared item
// by item: the JSON of unchanged paragraphs is equal text, never escaped into a larger string.
type Signature = readonly (string | number | boolean | null)[];
const signatures = new WeakMap<ParagraphPiecesProps, Signature>();
function signature(props: ParagraphPiecesProps): Signature {
  let known = signatures.get(props);
  if (known !== undefined) return known;
  const { paragraph, fields, layout } = props;
  const body = fields?.body;
  const story = body && (surfaceAt(body, paragraph.id)?.index ?? body);
  const at = story?.indexOf(paragraph.id) ?? -1;
  const cell = story?.cells.get(paragraph.id)?.position;
  // Spacing and borders depend on the paragraphs either side in the same story or cell.
  const beside = (delta: number) => {
    const other = at < 0 ? undefined : story?.paragraphs[at + delta];
    return other ? [jsonOf(other), story?.cells.get(other.id)?.position === cell] : [null, null];
  };
  let notes: Record<string, string> | undefined;
  for (const run of paragraph.runs ?? [])
    if (run.object?.kind === 'note') {
      const id = run.object.note;
      (notes ??= {})[id] = body?.doc.notes?.find((n) => n.id === id)?.kind ?? '';
    }
  const sections = paragraph.sectionEnd && body ? sectionsOf(body.doc) : undefined;
  const pieces = layout?.pieces.get(paragraph.id);
  known = [
    body && layout ? paragraphLayoutKey(paragraph, body, layout) : jsonOf(paragraph),
    !layout && fields
      ? (JSON.stringify(
          fieldLabels(paragraph, fields.body, fields.layout, fields.pages, props.page ?? 0),
        ) ?? null)
      : null,
    ...beside(-1),
    ...beside(1),
    pieces ? JSON.stringify(pieces) : null,
    layout?.splitParagraphs.get(paragraph.id) ?? null,
    body?.doc.page.defaultTabStop ?? null,
    notes ? JSON.stringify(notes) : null,
    sections?.[sections.findIndex((s) => s.end === paragraph.id) + 1]?.page.section?.start ?? null,
    caretIn(props) ?? null,
  ];
  signatures.set(props, known);
  return known;
}
function sameSignature(a: ParagraphPiecesProps, b: ParagraphPiecesProps) {
  const x = signature(a),
    y = signature(b);
  return x.length === y.length && x.every((item, i) => item === y[i]);
}

export function sameParagraphPieces(a: ParagraphPiecesProps, b: ParagraphPiecesProps) {
  return (
    a.styles === b.styles &&
    a.again === b.again &&
    a.page === b.page &&
    a.printPage === b.printPage &&
    !a.layout === !b.layout &&
    !a.fields === !b.fields &&
    a.fields?.styles === b.fields?.styles &&
    a.fields?.commands === b.fields?.commands &&
    sameSignature(a, b)
  );
}

/** A paragraph's pieces, one a page or column. Drawn again only when what it shows changes:
 * an edit elsewhere in a long document draws one paragraph, not every paragraph's pieces. */
export const ParagraphPieces = memo(function ParagraphPieces(props: ParagraphPiecesProps) {
  const { fields = null, selected, styles, layout, page = 0, again = 0, printPage } = props;
  signature(props);
  const paragraph = useContext(StylePreview)?.get(props.paragraph.id) ?? props.paragraph;
  const showMarks = useContext(FormattingMarks);
  const json =
    fields && layout ? paragraphLayoutKey(paragraph, fields.body, layout) : jsonOf(paragraph);
  const pieces = layout
    ? piecesOf(paragraph, layout, json)
    : [{ from: 0, to: lengthOf(paragraph), first: true, last: true, page, margin: 0 }];
  const style = styleOf(styles, paragraph);
  const inputs = pieceInputs(paragraph, style, fields);
  const lines = pieces
    .filter((piece) => printPage === undefined || piece.page === printPage)
    .map((piece) => (
      <FieldPage key={piece.from + ':' + again} value={piece.page}>
        <ParagraphText
          paragraph={paragraph}
          style={style}
          json={json}
          cellCaret={
            selected?.focus.paragraph === paragraph.id && collapsed(selected)
              ? selected.focus.at
              : undefined
          }
          {...piece}
          margin={printPage === undefined ? piece.margin : 0}
          fieldLabels={
            fields
              ? fieldLabels(paragraph, fields.body, fields.layout, fields.pages, piece.page)
              : undefined
          }
          {...inputs}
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
}, sameParagraphPieces);
