// A document as it prints (`DocumentView`, from `@usual-office/editor/docs`): its stored text
// laid out on pages as the editor lays it out (`PageLayouter`), measured in a copy no one sees,
// and drawn on paper by `DocumentPaper`, which Print and the PDF of chosen tabs print.

import type { Doc, DocStyle, DocTableStyle } from '@usual-office/core/docs';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';

import type { Document } from '@usual-office/core/docs';
import type { Session } from '@usual-office/session';
import { withEngine } from '../workbook/others.ts';

import { DocPages, pageStyles } from '../doc/DocPages.tsx';
import '../doc/doc.css';
import { DocumentPaper } from '../doc/DocumentPaper.tsx';
import { clearFontMetrics, fontMetricsRevision } from '../doc/lineMetrics.ts';
import { DocIndex, stylesByName } from '../doc/model.ts';
import { PageLayouter } from '../doc/pageLayouter.ts';
import { PAGE_GAP, pixels } from '../doc/pages.ts';
import { DocumentText } from '../doc/parts/DocumentText.tsx';
import '../doc/parts/parts.css';
import { positionDrawings } from '../doc/picture/DrawingFlow.tsx';
import { FontMetricsRevision, type PageLayout } from '../doc/Piece.tsx';
import { person, ReviewAppearance } from '../doc/review/appearance.ts';
import { sectionsOf } from '../doc/sections.ts';
import { withTableEnd } from '../doc/table/blocks.ts';
import { useDocumentFonts } from '../doc/useDocumentFonts.ts';
import { useStored, useZoom, type ViewProps, ViewStatus } from './ViewRoot.tsx';

export type DocumentViewProps = ViewProps & {
  /** The page shown, from 1. None: every page. */
  page?: number | undefined;
};

type Read = { doc: Doc; styles: DocStyle[]; tableStyles: DocTableStyle[] };

async function readDocument(session: Session, tab: string): Promise<Read | undefined> {
  const read = await withEngine(session, tab, (engine) => {
    const model = engine as Document;
    return {
      doc: withTableEnd(model.editorView().doc),
      styles: model.docStyles(),
      tableStyles: model.docTableStyles(),
    };
  });
  if (!read) throw new Error('There is no such document.');
  return read;
}

/** Printed as it is: no tracked change marked. */
const PRINTED = { markup: 'No Markup', textMarkup: 'No Markup', person } as const;
const NOT_LAID_OUT: PageLayout = { pieces: new Map(), pages: 1, splitParagraphs: new Map() };

/** The document's pages. */
export function DocumentViewPages({ session, tab, page, scale, width }: DocumentViewProps) {
  const { value, done, error } = useStored(session, tab, () => readDocument(session, tab));
  if (!value) return <ViewStatus done={done} error={error} />;
  return <LaidOut read={value} page={page} scale={scale} width={width} />;
}

function LaidOut({
  read,
  page,
  scale,
  width,
}: { read: Read } & Pick<DocumentViewProps, 'page' | 'scale' | 'width'>) {
  const { doc, tableStyles } = read;
  const index = useMemo(() => new DocIndex(doc), [doc]);
  const styles = useMemo(() => stylesByName(read.styles), [read.styles]);
  const sections = useMemo(() => sectionsOf(doc), [doc]);
  useDocumentFonts(index, styles);
  const [layout, setLayout] = useState(NOT_LAID_OUT);
  const [settled, setSettled] = useState(false);
  const [layouter] = useState(() => new PageLayouter());
  const flow = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const paper = useRef<HTMLDivElement>(null);

  // A face that loads changes where lines break: measured again.
  useEffect(() => {
    const loaded = () => {
      clearFontMetrics();
      layouter.measures.clear();
      // Drawn and laid out again.
      setLayout((laid) => ({ ...laid }));
    };
    document.fonts.addEventListener('loadingdone', loaded);
    return () => document.fonts.removeEventListener('loadingdone', loaded);
  }, [layouter]);
  // Laid out after each drawing of the measured copy, until it settles.
  useLayoutEffect(() => {
    const root = body.current;
    if (!root) return;
    const next = layouter.layOut(root, doc.page, {
      index,
      styles,
      scale: 1,
      pageGap: PAGE_GAP,
      layout,
      markup: PRINTED.markup,
      flowRoot: flow.current,
    });
    if (next) setLayout(next);
    setSettled(!next);
  }, [layouter, doc.page, index, styles, layout]);
  useLayoutEffect(() => {
    for (const sheet of paper.current?.querySelectorAll<HTMLElement>('.doc-print-page') ?? [])
      positionDrawings(sheet, index, 1);
  });

  const drawing = useMemo(
    () => ({ body: index, tableStyles, styles, layout, pageGap: PAGE_GAP }),
    [index, tableStyles, styles, layout],
  );
  const zoom = useZoom(pixels(doc.page.width), { scale, width });
  return (
    <FontMetricsRevision value={fontMetricsRevision()}>
      <ReviewAppearance value={PRINTED}>
        <div className="uo-view-measure" aria-hidden="true" inert>
          <DocPages
            sections={sections}
            layout={layout}
            pages={layout.pages}
            zoom={100}
            page={doc.page}
          >
            <DocumentText
              drawing={drawing}
              part={undefined}
              bodyRef={body}
              flowRef={flow}
              readOnly
            />
          </DocPages>
        </div>
      </ReviewAppearance>
      <div
        ref={paper}
        className="uo-view-pages uo-view-paper"
        data-state={settled ? 'ready' : 'laying-out'}
        style={{ ...pageStyles(doc.page), zoom }}
      >
        <DocumentPaper
          index={index}
          tableStyles={tableStyles}
          styles={styles}
          layout={layout}
          page={doc.page}
          only={page === undefined ? undefined : page - 1}
          pageRules={false}
        />
      </div>
    </FontMetricsRevision>
  );
}
