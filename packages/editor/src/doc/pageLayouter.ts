// The pages laid out (DOCS-PAGE-002): each paragraph's lines measured as drawn, and placed on
// pages, until the drawing settles. The document editor lays its text out with it, and
// `DocumentView` the text it measures to draw the pages as they print.

import type { DocPage } from '@usual-office/core/docs';

import { positionDrawings } from './picture/DrawingFlow.tsx';
import { joinedFlow } from './review/flow.ts';
import { measureLines, piecesById } from './dom.ts';
import { sameLayout } from './layout.ts';
import {
  type DocIndex,
  paragraphEdges,
  shownParagraph,
  styledParagraph,
  styleOf,
  type Styles,
} from './model.ts';
import { pixels } from './pages.ts';
import { paragraphLayoutKey } from './parts/Fields.tsx';
import { documentFlow } from './parts/flow.ts';
import type { PageLayout, PieceAt } from './Piece.tsx';
import { layoutSections } from './sectionLayout.ts';
import { locateCellParagraphs } from './table/pagination.ts';

/** How many times the pages are laid out again in a row, at most, before they settle. */
const MOST_LAYOUTS = 6;

/** A paragraph's lines as measured, kept until it changes: lines do not change where they are. */
type Measure = {
  json: string;
  lines: number[];
  starts: Map<number, number | undefined>;
  wrapped?: boolean;
};

/** What was drawn, to lay out. */
export type LayOutDrawing = {
  index: DocIndex | undefined;
  styles: Styles;
  scale: number;
  pageGap: number;
  layout: PageLayout;
  showMarks?: boolean;
  markup?: string;
  /** The text's flow; none: `root`. */
  flowRoot?: HTMLElement | null;
};

/** One document's layout as it is measured: its paragraphs' lines kept between drawings. */
export class PageLayouter {
  readonly measures = new Map<string, Measure>();
  /** The faces the page had not asked for when the text was last measured. */
  readonly unrequestedFaces = new Set<FontFace>();
  /** How many times in a row the pages were laid out again. */
  layouts = 0;
  #wrappedPages = new Set<number>();
  #markup: string | undefined;
  #textWidth: string | undefined;

  /**
   * The pages laid out from what is drawn in `root` (the text's body) on `page`: a new layout,
   * or none when it stays as it is.
   */
  layOut(root: HTMLElement, page: DocPage, drawing: LayOutDrawing): PageLayout | undefined {
    const { index, styles, scale, layout } = drawing;
    if (index === undefined) return undefined;
    // Print hides the editor. Keep its last layout until the text can be measured again.
    if (root.getClientRects().length === 0) return undefined;
    const { margins } = page;
    const textWidth = JSON.stringify([
      page.width - margins.left - margins.right,
      page.columns,
      index.doc.styles,
    ]);
    if (this.#textWidth !== textWidth || this.#markup !== drawing.markup) {
      this.#markup = drawing.markup;
      this.#textWidth = textWidth;
      this.measures.clear();
      this.layouts = 0;
      // Break offsets belong to the old wrapping width. Measure whole paragraphs first.
      if (
        layout.splitParagraphs.size > 0 ||
        [...layout.pieces.values()].some((p) => p[0]?.column !== undefined)
      ) {
        return { pieces: new Map(), pages: 1, splitParagraphs: new Map() };
      }
    }
    const hasDrawings = root.querySelector('[data-drawing-anchor]') !== null;
    if (
      hasDrawings ||
      drawing.flowRoot?.parentElement?.querySelector('.doc-margin [data-drawing-anchor]')
    )
      positionDrawings(root, index, scale);
    // Only pages containing a text-wrapping floating drawing can alter paragraph line breaks.
    // Other pages keep their cached line measures across edits!
    const wrappedPages = new Set<number>();
    if (hasDrawings) {
      for (const anchor of root.querySelectorAll<HTMLElement>('[data-drawing-anchor]')) {
        const raw = anchor.dataset['drawingAnchor'];
        if (raw && (raw.includes('"behindText"') || raw.includes('"inFrontOfText"'))) continue;
        const p = anchor.closest<HTMLElement>('p');
        wrappedPages.add(Number(p?.dataset['drawingPage'] ?? 0));
      }
      for (const p of root.querySelectorAll<HTMLElement>('p[data-two-sided]')) {
        wrappedPages.add(Number(p.dataset['drawingPage'] ?? 0));
      }
    }
    // If a page previously had a wrapped float that was removed or moved, clear stale wrapped
    // measures (and any paragraphs that were on that page).
    let removedWrappedPage = false;
    for (const prevPage of this.#wrappedPages) {
      if (!wrappedPages.has(prevPage)) {
        removedWrappedPage = true;
        break;
      }
    }
    if (removedWrappedPage) {
      for (const [id, m] of this.measures) {
        if (m.wrapped) this.measures.delete(id);
      }
    }
    this.#wrappedPages = wrappedPages;
    const pieces = piecesById(drawing.flowRoot?.parentElement ?? root);
    const geometry = new Map<string, ReturnType<typeof measureLines>>();
    function linesOf(id: string) {
      let lines = geometry.get(id);
      if (lines === undefined) {
        lines = measureLines(pieces.get(id) ?? [], scale);
        geometry.set(id, lines);
      }
      return lines;
    }
    const measured = documentFlow(
      index,
      root.parentElement ?? root,
      scale,
      (paragraph) => {
        const json = paragraphLayoutKey(paragraph, index, layout);
        const first = pieces.get(paragraph.id)?.[0];
        const clean = drawing.markup !== undefined && drawing.markup !== 'All Markup';
        // A joined paragraph can wrap differently when its neighbour changes.
        const joined =
          clean && (paragraph.joined || first?.previousElementSibling?.hasAttribute('data-joined'));
        const paragraphPage = Number(first?.dataset?.['drawingPage'] ?? 0);
        const nearDrawing =
          hasDrawings &&
          (wrappedPages.has(paragraphPage) ||
            first?.hasAttribute?.('data-two-sided') === true ||
            first?.querySelector?.('[data-wrap-space]') !== null);
        let measure = joined || nearDrawing ? undefined : this.measures.get(paragraph.id);
        if (measure?.wrapped) measure = undefined;
        if (measure === undefined || measure.json !== json) {
          const lines = linesOf(paragraph.id).heights;
          measure = {
            json,
            lines: lines.length === 0 ? [0] : lines,
            starts: new Map(),
            wrapped: nearDrawing,
          };
          this.measures.set(paragraph.id, measure);
        }
        const style = styleOf(styles, paragraph);
        paragraph = styledParagraph(style, paragraph);
        const shown = shownParagraph(style, paragraph);
        const edges = paragraphEdges(paragraph, shown, index, styles);
        const measuredParagraph = {
          id: paragraph.id,
          before: pixels(edges.before),
          after: pixels(edges.after),
          widowControl: paragraph.widowControl ?? true,
          keepNext: paragraph.keepNext,
          keepLines: paragraph.keepLines,
          lines: measure.lines,
          pageBreakBefore: paragraph.pageBreakBefore,
          pageBreakAfter: paragraph.pageBreakAfter,
          breakClearance:
            drawing.showMarks &&
            (paragraph.pageBreakAfter || paragraph.sectionEnd || paragraph.sectionBreakAfter)
              ? pixels(edges.after) + 16
              : 0,
          columnBreakBefore: paragraph.columnBreakBefore,
        };
        if (paragraph.pageBreakAfter && !paragraph.runs?.length) {
          return { ...measuredParagraph, before: 0, after: 0, lines: [0] };
        }
        return joined ? joinedFlow(measuredParagraph, first) : measuredParagraph;
      },
      (id, line) => linesOf(id).start(line),
    );
    const laid = layoutSections(index, root, pieces, measured, scale, drawing.pageGap);
    // Lines to where they start in the text, read from the paragraphs as drawn.
    const next = new Map<string, PieceAt[]>();
    const splitParagraphs = new Map<string, string>();
    for (const [id, at] of laid.pieces) {
      const measure = this.measures.get(id);
      const mine: PieceAt[] = [];
      for (const piece of at) {
        if (piece.from !== undefined || piece.line === 0) {
          mine.push({ ...piece, from: piece.from ?? 0 });
          continue;
        }
        let from = measure?.starts.get(piece.line);
        if (from === undefined && measure?.starts.has(piece.line) !== true) {
          from = linesOf(id).start(piece.line);
          measure?.starts.set(piece.line, from);
        }
        if (from !== undefined && from > 0) mine.push({ ...piece, from });
      }
      next.set(id, mine);
      if (mine.length > 1 && measure !== undefined) splitParagraphs.set(id, measure.json);
    }
    // Reading the line and page geometry above requests the faces needed to draw this text.
    // A face still unloaded here can later be requested by the ribbon's style previews.
    this.unrequestedFaces.clear();
    for (const face of document.fonts) {
      if (face.status === 'unloaded') this.unrequestedFaces.add(face);
    }
    locateCellParagraphs(index, next);
    const result = {
      pieces: next,
      pages: laid.pages,
      splitParagraphs,
      ...(laid.sections && { sections: laid.sections }),
      ...(laid.lineNumbers && { lineNumbers: laid.lineNumbers }),
    };
    if (samePieces(result, layout)) {
      this.layouts = 0;
      return undefined;
    }
    // Laid out again until it settles: each drawing moves what comes after it.
    if (this.layouts >= MOST_LAYOUTS) {
      this.layouts = 0;
      return undefined;
    }
    this.layouts += 1;
    return result;
  }
}

/** A layout without the paragraphs in one piece not pushed down: as if not laid out yet. */
function plainLayout(x: PageLayout) {
  const pieces = new Map<string, { line: number; margin: number; page: number }[]>();
  for (const [id, at] of x.pieces) {
    if (
      at.length === 1 &&
      at[0]?.margin === 0 &&
      at[0].page === 0 &&
      at[0].noteTop === undefined &&
      at[0].column === undefined
    )
      continue;
    pieces.set(
      id,
      at.map((p) => ({ ...p, line: p.from })),
    );
  }
  return { pieces, pages: x.pages, ...(x.lineNumbers && { lineNumbers: x.lineNumbers }) };
}

function samePieces(a: PageLayout, b: PageLayout): boolean {
  if (JSON.stringify(a.sections) !== JSON.stringify(b.sections)) return false;
  for (const [id, json] of a.splitParagraphs) if (b.splitParagraphs.get(id) !== json) return false;
  return sameLayout(plainLayout(a), plainLayout(b));
}
