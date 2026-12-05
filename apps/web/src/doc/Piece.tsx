// A piece of a paragraph as drawn (`DocEditor.tsx`): its text from one offset to another, on
// one page, a `<p>` with its runs as spans, set as its style and its own settings make it.

import type { DocStyle, Marks, Paragraph } from '@usual-office/core';
import { type CSSProperties, memo, useContext } from 'react';

import {
  HYPERLINK_COLOR,
  LINE_SEPARATOR,
  textOf,
  type Place,
  runsIn,
  shownMarks,
  shownParagraph,
} from './model.ts';
import { ReviewAppearance, revisionStyle } from './review/appearance.ts';
import { InlineObject } from './InlineObject.tsx';

import { RunLink } from './insert/RunLink.tsx';
import { cssFontName } from './font.ts';
import { columnStyle, type ColumnPosition } from './columns.ts';
import { useTwoSidedWrap, WrapSpace } from './picture/DrawingFlow.tsx';
import { pixels } from './pages.ts';

/** A line's height in Calibri, of its size: Word's single line spacing. */
const LINE = 1.22;

/** A font as CSS names it, with what has its metrics where it is not installed. */
export function fontFamily(font: string): string {
  const name = cssFontName(font);
  return font.startsWith('Calibri') ? `${name}, Carlito, sans-serif` : `${name}, sans-serif`;
}

const px = (points: number) => `${pixels(points)}px`;

function runStyle(style: DocStyle, marks: Marks): CSSProperties {
  const css: CSSProperties = {};
  if (marks.font !== undefined) css.fontFamily = fontFamily(marks.font);
  if (marks.size !== undefined) css.fontSize = `${marks.size}pt`;
  css.color = marks.color ?? (marks.link === undefined ? undefined : HYPERLINK_COLOR);
  if (marks.bold !== undefined) css.fontWeight = marks.bold ? 700 : 400;
  if (marks.italic !== undefined) css.fontStyle = marks.italic ? 'italic' : 'normal';
  const underline = marks.underline ?? (marks.link !== undefined || style.underline === true);
  const lines = [underline && 'underline', marks.strike === true && 'line-through'];
  const decoration = lines.filter(Boolean).join(' ');
  if (decoration !== '') css.textDecorationLine = decoration;
  if (marks.highlight !== undefined) css.backgroundColor = marks.highlight;
  if (marks.script !== undefined) {
    css.verticalAlign = marks.script === 'sub' ? 'sub' : 'super';
    // Word draws sub- and superscript at two thirds of the size.
    css.fontSize = `${((marks.size ?? style.size) * 2) / 3}pt`;
  }
  return css;
}

export type PieceProps = ColumnPosition & {
  paragraph: Paragraph;
  /** The paragraph as JSON: drawn again only when it changes. */
  json: string;
  style: DocStyle;
  from: number;
  to: number;
  first: boolean;
  last: boolean;
  /** Pixels it is pushed down by, to the top of its page's text. */
  margin: number;
  replica?: boolean;

  cellCaret?: number | undefined;
};

export const Piece = memo(
  function Piece({
    paragraph,
    style,
    from,
    to,
    first,
    last,
    margin,

    replica,
    cellCaret,
    column,
    columnTop,
    page,
  }: PieceProps) {
    const { markup, person } = useContext(ReviewAppearance);
    const shown = shownParagraph(style, paragraph);
    const css: CSSProperties = {
      ...columnStyle({ column, columnTop, page }),
      marginTop: column !== undefined || margin === 0 ? undefined : margin,
      paddingTop: first ? px(shown.spaceBefore) : 0,
      paddingBottom: last ? px(shown.spaceAfter) : 0,
      paddingLeft:
        column === undefined
          ? px(Math.max(0, shown.indentLeft))
          : 'calc(var(--doc-note-inset, 0px) + ' + px(Math.max(0, shown.indentLeft)) + ')',
      paddingRight: px(Math.max(0, shown.indentRight)),
      marginLeft: shown.indentLeft < 0 ? px(shown.indentLeft) : undefined,
      marginRight: shown.indentRight < 0 ? px(shown.indentRight) : undefined,
      textIndent: first ? px(shown.indentFirst) : 0,
      textAlign: shown.align,
      // A piece the paragraph goes on from is its lines but the last: justified to the end.
      textAlignLast: !last && shown.align === 'justify' ? 'justify' : undefined,
      fontFamily: fontFamily(style.font),
      fontSize: `${style.size}pt`,
      color: style.color,
      fontWeight: style.bold === true ? 700 : 400,
      fontStyle: style.italic === true ? 'italic' : 'normal',
      letterSpacing: style.letterSpacing === undefined ? undefined : `${style.letterSpacing}pt`,
      lineHeight: LINE * shown.lineSpacing,
      ['--doc-hang' as string]: `${Math.max(0, -pixels(shown.indentFirst))}px`,
    };
    const twoSided = useTwoSidedWrap(page ?? 0);
    const originalRuns = runsIn(paragraph, from, to);
    const runs = twoSided
      ? originalRuns.flatMap((run) => {
          if (run.marks.object) return [run];
          return [...run.text.matchAll(/[^\s]+[ \t]*|\s+/gu)].map((match) => ({
            ...run,
            from: run.from + match.index,
            to: run.from + match.index + match[0].length,
            text: match[0],
          }));
        })
      : originalRuns;
    if (first && paragraph.label !== undefined) {
      const mark = shownMarks(style, paragraph.mark ?? {});
      Object.assign(css, {
        '--doc-label-font': fontFamily(mark.font),
        '--doc-label-size': `${mark.size}pt`,
        '--doc-label-weight': mark.bold ? 700 : 400,
        '--doc-label-style': mark.italic ? 'italic' : 'normal',
        '--doc-label-color': mark.color,
      });
    }
    if (runs.length === 0 && paragraph.mark) Object.assign(css, runStyle(style, paragraph.mark));
    const breakEnd =
      last && (runs.at(-1)?.text.endsWith(LINE_SEPARATOR) || (from > 0 && from === to));
    const emptyLine = markup !== 'All Markup' && runs.every((run) => run.marks.deleted);
    return (
      <p
        className="doc-p"
        data-two-sided={twoSided || undefined}
        data-drawing-page={page ?? 0}
        data-p={replica ? undefined : paragraph.id}
        data-joined={markup !== 'All Markup' && last && paragraph.joined ? true : undefined}
        data-column={column}
        data-from={from}
        data-to={to}
        data-label={first ? paragraph.label : undefined}
        data-has-objects={runs.some((run) => run.marks.object !== undefined) || undefined}
        style={css}
      >
        <WrapSpace id={paragraph.id} from={from} />
        {!breakEnd && (runs.length === 0 || emptyLine) && <br />}
        {runs.map((run) => {
          const look = runStyle(style, run.marks);
          revisionStyle(look, run.marks, markup, person);
          if (run.marks.object !== undefined) {
            return (
              <InlineObject
                key={run.from}
                object={run.marks.object}
                place={{ paragraph: paragraph.id, at: run.from }}
                style={look}
              />
            );
          }
          const text = run.text.replaceAll(LINE_SEPARATOR, '\n');
          return run.marks.link === undefined ? (
            <span key={run.from} data-at={run.from} style={look}>
              {text}
            </span>
          ) : (
            <RunLink key={run.from} at={run.from} address={run.marks.link} style={look}>
              {text}
            </RunLink>
          );
        })}
        {breakEnd && (
          <span className="doc-break-end" data-at={to} data-caret={cellCaret === to || undefined}>
            <br />
          </span>
        )}
      </p>
    );
  },
  (a, b) =>
    a.json === b.json &&
    a.replica === b.replica &&
    a.style === b.style &&
    a.from === b.from &&
    a.to === b.to &&
    a.first === b.first &&
    a.last === b.last &&
    a.margin === b.margin &&
    a.column === b.column &&
    a.columnTop === b.columnTop &&
    a.page === b.page &&
    a.cellCaret === b.cellCaret,
);

/** Where each paragraph's pieces start in its text, from the pages' layout. */
export type PieceAt = ColumnPosition & {
  from: number;
  margin: number;
  page: number;
  repeat?: boolean;
  noteTop?: number;
};
export type Pieces = ReadonlyMap<string, readonly PieceAt[]>;
export type PageLayout = {
  lineNumbers?: import('./layout.ts').PageLineNumbers;
  pieces: Pieces;
  pages: number;
  splitParagraphs: ReadonlyMap<string, string>;
};

const ONE_PIECE: readonly PieceAt[] = [{ from: 0, margin: 0, page: 0 }];

/** The pieces of each paragraph as drawn: its text between where each starts. */
export function piecesOf(paragraph: Paragraph, layout: PageLayout, json: string) {
  const at = layout.pieces.get(paragraph.id) ?? ONE_PIECE;
  const text = textOf(paragraph);
  const length = text.length;
  // A changed paragraph must wrap as a whole before the browser measures its new lines.
  const current = layout.splitParagraphs.get(paragraph.id) === json;
  const kept = at.filter(
    (p, i) =>
      i === 0 ||
      (current &&
        p.from > 0 &&
        (p.from < length || (p.from === length && text.endsWith(LINE_SEPARATOR))) &&
        !(text.charCodeAt(p.from) >= 0xdc00 && text.charCodeAt(p.from) <= 0xdfff)),
  );
  return kept.map((piece, i) => ({
    ...piece,
    from: i === 0 ? 0 : piece.from,
    to: kept[i + 1]?.from ?? length,
    first: i === 0,
    last: i === kept.length - 1,
  }));
}

/** The page (from 0) a place is on. */
export function pageOf(pieces: Pieces, place: Place): number {
  const at = pieces.get(place.paragraph) ?? ONE_PIECE;
  let page = at[0]?.page ?? 0;
  for (const piece of at) if (piece.from <= place.at && piece.from > 0) page = piece.page;
  return page;
}
