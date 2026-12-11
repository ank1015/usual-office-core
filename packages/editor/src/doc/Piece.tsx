// A piece of a paragraph as drawn (`DocEditor.tsx`): its text from one offset to another, on
// one page, a `<p>` with its runs as spans, set as its style and its own settings make it.

import type { DocStyle, Marks, Paragraph } from '@usual-office/core/docs';
import {
  type ContextType,
  type CSSProperties,
  memo,
  useContext,
  createContext,
  useLayoutEffect,
  useRef,
} from 'react';

import {
  HYPERLINK_COLOR,
  LINE_SEPARATOR,
  textOf,
  type Place,
  runsIn,
  effectiveMarks,
  styledParagraph,
  shownMarks,
  shownParagraph,
  paragraphEdges,
} from './model.ts';
import { previousFormat } from './review/original.ts';
import { ReviewAppearance, revisionStyle } from './review/appearance.ts';
import { InlineObject } from './InlineObject.tsx';

import { RunLink } from './insert/RunLink.tsx';
import { singleLineRatio } from './lineMetrics.ts';
import { fontStack, wordFontWeight } from '../editor/fonts.ts';
import { columnStyle, type ColumnPosition } from './columns.ts';
import { useTwoSidedWrap, WrapSpace } from './picture/DrawingFlow.tsx';
import { pixels } from './pages.ts';

import { DocumentFields, fieldLabels, type FieldLabels } from './parts/Fields.tsx';
import { surfaceAt } from './parts/indexes.ts';
import { layoutTabs } from './tabLayout.ts';
export const FontMetricsRevision = createContext(0);
export const FormattingMarks = createContext(false);

/** A font as CSS names it, with what has its metrics where it is not installed. */
export const fontFamily = fontStack;

const px = (points: number) => `${pixels(points)}px`;

function runStyle(style: DocStyle, marks: Marks): CSSProperties {
  const css: CSSProperties = {};
  if (marks.font !== undefined) css.fontFamily = fontFamily(marks.font);
  if (marks.size !== undefined) css.fontSize = `${marks.size}pt`;
  css.color = marks.color ?? (marks.link === undefined ? undefined : HYPERLINK_COLOR);
  if (marks.bold !== undefined || marks.font !== undefined)
    css.fontWeight = wordFontWeight(marks.font ?? style.font, marks.bold ?? style.bold);
  if (marks.italic !== undefined) css.fontStyle = marks.italic ? 'italic' : 'normal';
  const underline = marks.underline ?? (marks.link !== undefined || style.underline === true);
  if (marks.caps) css.textTransform = 'uppercase';
  if (marks.smallCaps) css.fontVariantCaps = 'small-caps';
  if (underline && marks.underlineStyle === 'double') css.textDecorationStyle = 'double';
  if (underline && marks.underlineColor) css.textDecorationColor = marks.underlineColor;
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

  fieldLabels?: FieldLabels | undefined;
  cellCaret?: number | undefined;
};

/** What a piece draws from the rest of the document: its neighbours' spacing and borders,
 * the kind of each note it refers to, and the default tab stops. */
export type PieceInputs = {
  edges: ReturnType<typeof paragraphEdges>;
  interval: number;
  noteKinds: Record<string, string>;
};
export function pieceInputs(
  paragraph: Paragraph,
  style: DocStyle,
  fields: ContextType<typeof DocumentFields>,
): PieceInputs {
  paragraph = styledParagraph(style, paragraph);
  const story = fields && (surfaceAt(fields.body, paragraph.id)?.index ?? fields.body);
  const edges = paragraphEdges(paragraph, shownParagraph(style, paragraph), story, fields?.styles);
  const noteKinds: Record<string, string> = {};
  for (const run of paragraph.runs ?? []) {
    if (run.object?.kind !== 'note') continue;
    const id = run.object.note;
    const kind = fields?.body.doc.notes?.find((n) => n.id === id)?.kind;
    if (kind) noteKinds[id] = kind;
  }
  return { edges, interval: fields?.body.doc.page.defaultTabStop ?? 36, noteKinds };
}

export function Piece(props: PieceProps) {
  const fields = useContext(DocumentFields);
  return (
    <ParagraphText
      fieldLabels={
        fields
          ? fieldLabels(props.paragraph, fields.body, fields.layout, fields.pages, props.page)
          : undefined
      }
      {...props}
      {...pieceInputs(props.paragraph, props.style, fields)}
    />
  );
}

function sameDocStyle(a: DocStyle, b: DocStyle): boolean {
  if (a === b) return true;
  const keys = Object.keys(a) as (keyof DocStyle)[];
  if (keys.length !== Object.keys(b).length) return false;
  for (const k of keys) if (!Object.is(a[k], b[k])) return false;
  return true;
}

/** A piece drawn from inputs its caller read: see `ParagraphPieces`. */
export const ParagraphText = memo(
  function ParagraphText({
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
    edges,
    interval,
    noteKinds,
    fieldLabels: labels,
    ...position
  }: PieceProps & PieceInputs) {
    useContext(FontMetricsRevision);
    const { textMarkup: markup, person } = useContext(ReviewAppearance);
    paragraph = styledParagraph(style, paragraph);
    const shown = shownParagraph(style, paragraph);
    const showMarks = useContext(FormattingMarks);
    const el = useRef<HTMLParagraphElement>(null);
    const hasTabs = (paragraph.runs ?? []).some((r) => !r.object && r.text.includes('\t'));
    const tabStops = paragraph.tabStops;
    const tabSpec = useRef({ tabStops, interval });
    useLayoutEffect(() => {
      tabSpec.current = { tabStops, interval };
      if (!hasTabs) return;
      const p = el.current;
      if (p && p.querySelector('[data-tab]')) layoutTabs(p, tabStops, interval);
    });
    useLayoutEffect(() => {
      if (!hasTabs) return;
      const p = el.current;
      if (!p) return;
      const measure = () => {
        const { tabStops: stops, interval: step } = tabSpec.current;
        if (p.querySelector('[data-tab]')) layoutTabs(p, stops, step);
      };
      const observer = new ResizeObserver(measure);
      observer.observe(p);
      document.fonts.addEventListener('loadingdone', measure);
      return () => {
        observer.disconnect();
        document.fonts.removeEventListener('loadingdone', measure);
      };
    }, [hasTabs, el, tabSpec]);
    const border = (edge: NonNullable<Paragraph['borders']>['bottom']) =>
      edge &&
      px(edge.width) +
        ' ' +
        (edge.style === 'single' || edge.style === 'wave'
          ? 'solid'
          : edge.style === 'thinThickThinSmallGap'
            ? 'double'
            : edge.style) +
        ' ' +
        edge.color;
    const bottom = last && edges.bottom;
    const pattern =
      bottom && (bottom.style === 'wave' || bottom.style === 'thinThickThinSmallGap')
        ? bottom.style === 'wave'
          ? 'url("data:image/svg+xml,' +
            encodeURIComponent(
              '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 8 3"><path d="M-2 1.5Q0 -1 2 1.5T6 1.5T10 1.5" fill="none" stroke="' +
                bottom.color +
                '"/></svg>',
            ) +
            '")'
          : 'linear-gradient(to bottom,' +
            bottom.color +
            ' 0 15%,transparent 15% 32%,' +
            bottom.color +
            ' 32% 68%,transparent 68% 85%,' +
            bottom.color +
            ' 85% 100%)'
        : undefined;
    const bars = paragraph.tabStops?.filter((s) => s.alignment === 'bar') ?? [];
    const lineRatio = singleLineRatio(style.font);
    const css: CSSProperties = {
      ...columnStyle({ ...position, column, columnTop, page }),
      marginTop: column !== undefined || margin === 0 ? undefined : margin,
      backgroundColor: paragraph.shading,
      borderTop: first ? border(edges.top) : undefined,
      borderBottom: last ? border(edges.bottom) : undefined,
      borderLeft: border(paragraph.borders?.left),
      borderRight: border(paragraph.borders?.right),
      backgroundImage:
        bars.map(() => 'linear-gradient(currentColor,currentColor)').join(',') || undefined,
      backgroundSize: bars.map(() => '1px 100%').join(','),
      backgroundPosition: bars.map((s) => px(s.position) + ' top').join(','),
      backgroundRepeat: 'no-repeat',
      ...(pattern &&
        bottom && {
          borderBottomColor: 'transparent',
          backgroundImage: [
            pattern,
            ...bars.map(() => 'linear-gradient(currentColor,currentColor)'),
          ].join(','),
          backgroundSize: [
            (bottom.style === 'wave' ? '8px ' : '100% ') + px(bottom.width),
            ...bars.map(() => '1px 100%'),
          ].join(','),
          backgroundPosition: ['left bottom', ...bars.map((s) => px(s.position) + ' top')].join(
            ',',
          ),
          backgroundOrigin: 'border-box',
          backgroundRepeat: ['repeat-x', ...bars.map(() => 'no-repeat')].join(','),
        }),
      paddingTop: first ? px(edges.before) : 0,
      paddingBottom: last ? px(edges.after) : 0,
      paddingLeft:
        column === undefined
          ? px(Math.max(0, shown.indentLeft) + (paragraph.borders?.left?.offset ?? 0))
          : 'calc(var(--uo-doc-note-inset, 0px) + ' +
            px(Math.max(0, shown.indentLeft) + (paragraph.borders?.left?.offset ?? 0)) +
            ')',
      paddingRight: px(Math.max(0, shown.indentRight) + (paragraph.borders?.right?.offset ?? 0)),
      marginLeft: shown.indentLeft < 0 ? px(shown.indentLeft) : undefined,
      marginRight: shown.indentRight < 0 ? px(shown.indentRight) : undefined,
      textIndent: first ? px(shown.indentFirst) : 0,
      textAlign: paragraph.bidi && !paragraph.align ? 'right' : shown.align,
      // A piece the paragraph goes on from is its lines but the last: justified to the end.
      textAlignLast: !last && shown.align === 'justify' ? 'justify' : undefined,
      fontFamily: fontFamily(style.font),
      fontSize: `${style.size}pt`,
      color: style.color,
      fontWeight: wordFontWeight(style.font, style.bold),
      fontVariantLigatures: 'none',
      fontStyle: style.italic === true ? 'italic' : 'normal',
      letterSpacing: style.letterSpacing === undefined ? undefined : `${style.letterSpacing}pt`,
      lineHeight:
        paragraph.lineRule === 'exact'
          ? px(shown.lineSpacing)
          : paragraph.lineRule === 'atLeast'
            ? px(Math.max(style.size * lineRatio, shown.lineSpacing))
            : lineRatio * shown.lineSpacing,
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
    if (runs.length === 0 && paragraph.mark)
      Object.assign(css, runStyle(style, effectiveMarks(style, paragraph.mark)));
    const breakEnd =
      last && (runs.at(-1)?.text.endsWith(LINE_SEPARATOR) || (from > 0 && from === to));
    const emptyLine =
      markup !== 'All Markup' &&
      runs.every((run) => (markup === 'Original' ? run.marks.inserted : run.marks.deleted));
    return (
      <p
        ref={el}
        dir={paragraph.bidi ? 'rtl' : undefined}
        data-pilcrow={(showMarks && last) || undefined}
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
        data-break-caret={breakEnd && cellCaret === to ? '' : undefined}
        style={css}
      >
        <WrapSpace id={paragraph.id} from={from} />
        {!breakEnd && (runs.length === 0 || emptyLine) && <br />}
        {runs.map((run) => {
          const direct = markup === 'Original' ? previousFormat(run.marks) : run.marks;
          const noteId = direct.object?.kind === 'note' ? direct.object.note : undefined;
          const note = noteId && noteKinds[noteId];
          const marks = effectiveMarks(
            style,
            note
              ? {
                  characterStyle: note === 'foot' ? 'Footnote Reference' : 'Endnote Reference',
                  ...direct,
                }
              : direct,
          );
          const look = runStyle(style, marks);
          if (paragraph.lineRule === 'atLeast')
            look.lineHeight = px(
              Math.max(
                shown.lineSpacing,
                (marks.size ?? style.size) * singleLineRatio(marks.font ?? style.font),
              ),
            );
          if (!paragraph.lineRule && marks.font && marks.font !== style.font)
            look.lineHeight = singleLineRatio(marks.font) * shown.lineSpacing;
          revisionStyle(look, run.marks, markup, person);
          if (run.marks.object !== undefined) {
            return (
              <InlineObject
                key={run.from}
                object={run.marks.object}
                field={labels?.[run.from]}
                showMarks={showMarks}
                place={{ paragraph: paragraph.id, at: run.from }}
                style={look}
              />
            );
          }
          const text = run.text.replaceAll(LINE_SEPARATOR, '\n');
          const parts = text
            .split(marks.underlineStyle === 'words' ? /(\s)/ : showMarks ? /([ \t\n])/ : /(\t)/)
            .filter(Boolean);
          let at = run.from;
          return parts.map((part) => {
            const offset = at;
            at += part.length;
            const mark = showMarks ? { ' ': '·', '\t': '→', '\n': '↵' }[part] : undefined;
            const partLook =
              marks.underlineStyle === 'words' && /^\s+$/.test(part)
                ? { ...look, textDecorationLine: marks.strike ? 'line-through' : 'none' }
                : look;
            if (part === '\t' || run.marks.link === undefined)
              return (
                <span
                  key={offset}
                  data-at={offset}
                  data-tab={part === '\t' || undefined}
                  data-mark={mark}
                  style={partLook}
                >
                  {part}
                </span>
              );
            return (
              <RunLink
                key={offset}
                at={offset}
                mark={mark}
                address={run.marks.link}
                style={partLook}
              >
                {part}
              </RunLink>
            );
          });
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
    JSON.stringify(a.fieldLabels) === JSON.stringify(b.fieldLabels) &&
    a.interval === b.interval &&
    a.edges.before === b.edges.before &&
    a.edges.after === b.edges.after &&
    JSON.stringify(a.edges.top) === JSON.stringify(b.edges.top) &&
    JSON.stringify(a.edges.bottom) === JSON.stringify(b.edges.bottom) &&
    JSON.stringify(a.noteKinds) === JSON.stringify(b.noteKinds) &&
    a.replica === b.replica &&
    sameDocStyle(a.style, b.style) &&
    a.from === b.from &&
    a.to === b.to &&
    a.first === b.first &&
    a.last === b.last &&
    a.margin === b.margin &&
    a.column === b.column &&
    a.left === b.left &&
    a.width === b.width &&
    a.originX === b.originX &&
    a.originY === b.originY &&
    a.columnTop === b.columnTop &&
    a.page === b.page &&
    a.cellCaret === b.cellCaret,
);

/** Where each paragraph's pieces start in its text, from the pages' layout. */
export type PieceAt = ColumnPosition & {
  from: number;
  margin: number;
  page: number;
  endTop?: number;
  repeat?: boolean;
  noteTop?: number;
};
export type Pieces = ReadonlyMap<string, readonly PieceAt[]>;
export type PageLayout = {
  sections?: import('./sections.ts').SectionLayout;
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
