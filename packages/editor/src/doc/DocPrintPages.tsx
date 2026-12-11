import { LinkedContent } from '../dataLinks/LinkedContent.tsx';
import { DrawingFlow, positionDrawings } from './picture/DrawingFlow.tsx';
import type { DocPage } from '@usual-office/core';
import type { DocTableStyle } from '@usual-office/core';
import { TableBlock } from './table/TableBlock.tsx';
import { tablePages } from './table/pagination.ts';
import { memo, type ReactNode, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal, flushSync } from 'react-dom';

import { sectionsOf } from './sections.ts';
import type { PrintMode } from './docState.ts';
import { printDocument, printingEditor } from './print.ts';
import { useEditorInstance } from '../host.tsx';
import { usePdfCapture, usePdfOpen } from '../file/pdfState.ts';
import { person, ReviewAppearance } from './review/appearance.ts';
import { borderHidden, ColumnRules, PageLineNumbers, pageStyles } from './DocPages.tsx';
import { paragraphLayoutKey } from './parts/Fields.tsx';

import { type DocIndex, type Styles, styleOf } from './model.ts';
import { Contents, tocRow } from './parts/Contents.tsx';
import { FieldPage, DocumentFields } from './parts/Fields.tsx';
import { Endnotes, Footnotes, pageMargins } from './parts/Surfaces.tsx';
import { type PageLayout, Piece, piecesOf } from './Piece.tsx';

type PrintProps = Parameters<typeof PrintPages>[0];

/**
 * Build the print tree only when it is shown: the preview, or the browser's own Print. While a
 * PDF of chosen tabs is made, the tree is drawn off screen for it when this document's pages are
 * wanted, and the browser's Print prints that PDF instead (DOCS-BOOK-009).
 */
export const DocPrintPages = memo(function DocPrintPages(
  props: PrintProps & { id?: string | undefined },
) {
  const [printing, setPrinting] = useState(false);
  const exporting = usePdfOpen();
  const capture = usePdfCapture(props.id);
  const editor = useEditorInstance();
  useLayoutEffect(() => {
    const media = window.matchMedia('print');
    // The page prints one editor's pages: another on the page draws none.
    const mine = () => printingEditor().instances === editor.instances;
    const changed = () => setPrinting(media.matches && mine());
    const before = () => flushSync(() => setPrinting(mine()));
    const after = () => setPrinting(media.matches && mine());
    changed();
    media.addEventListener('change', changed);
    window.addEventListener('beforeprint', before);
    window.addEventListener('afterprint', after);
    return () => {
      media.removeEventListener('change', changed);
      window.removeEventListener('beforeprint', before);
      window.removeEventListener('afterprint', after);
    };
  }, [editor]);
  if (capture) return <PrintPages {...props} mode={undefined} capture={props.id} />;
  return props.mode !== undefined || (printing && !exporting) ? <PrintPages {...props} /> : null;
});

/** Paper uses the editor's page breaks and text styles, at their actual size. */
function PrintPages({
  mode,
  capture,
  name,
  close,
  index,
  tableStyles,
  styles,
  layout,
  page,
}: {
  mode: PrintMode | undefined;
  /** The document's ID, while its pages are drawn off screen for a PDF of chosen tabs. */
  capture?: string | undefined;
  name: string;
  close: () => void;
  index: DocIndex;
  tableStyles: DocTableStyle[];
  styles: Styles;
  layout: PageLayout;
  page: DocPage;
}) {
  const fields = useMemo(
    () => ({ body: index, styles, layout, pages: layout.pages }),
    [index, styles, layout],
  );
  const pages = useMemo(() => {
    const byPage: ReactNode[][] = Array.from({ length: layout.pages }, () => []);
    for (const block of index.doc.blocks) {
      if (block.kind === 'linked') {
        byPage[layout.pieces.get(block.id)?.[0]?.page ?? 0]?.push(
          <LinkedContent key={block.id} state={block} target={{ block: block.id }} print />,
        );
        continue;
      }
      if (block.kind === 'toc') {
        const tocPages = new Set(
          [undefined, ...(block.entries ?? [])].map(
            (_, i) => layout.pieces.get(tocRow(block, i))?.[0]?.page ?? 0,
          ),
        );
        for (const number of tocPages)
          byPage[number]?.push(
            <Contents key={block.id} toc={block} layout={layout} printPage={number} />,
          );
        continue;
      }
      if (block.kind === 'table') {
        const grid = index.tables.get(block.id);
        if (!grid) continue;
        const look = tableStyles.find((s) => s.name === (grid.table.style ?? 'Table Grid'));
        for (const part of tablePages(grid.table, layout.pieces))
          byPage[part.page]?.push(
            <TableBlock
              fields={fields}
              key={block.id + part.start}
              grid={grid}
              part={part}
              styles={styles}
              look={look}
              print
            />,
          );
        continue;
      }
      const paragraph = index.paragraph(block.id) ?? block;
      const style = styleOf(styles, paragraph);
      const json = paragraphLayoutKey(paragraph, index, layout);
      for (const piece of piecesOf(paragraph, layout, json)) {
        byPage[piece.page]?.push(
          <FieldPage key={`${paragraph.id}:${piece.from}`} value={piece.page}>
            <Piece paragraph={paragraph} json={json} style={style} {...piece} margin={0} />
          </FieldPage>,
        );
      }
    }
    return byPage;
  }, [index, styles, layout, tableStyles, fields]);

  useLayoutEffect(() => {
    document
      .querySelectorAll<HTMLElement>('.doc-print-page')
      .forEach((el) => positionDrawings(el, index, 1));
  });
  const paper = (
    <ReviewAppearance value={{ markup: 'No Markup', textMarkup: 'No Markup', person }}>
      <DocumentFields value={fields}>
        {pages.map((pieces, i) => {
          const sheet =
            sectionsOf(index.doc)[layout.sections?.sheets[i]?.section ?? 0]?.page ?? page;
          const drawing = { body: index, styles, layout, printPage: i };
          return (
            <div
              key={i}
              style={{
                ...pageStyles(sheet),
                ['--uo-doc-page-stride' as string]: '0px',
                page: 'sheet-' + i,
              }}
              className="doc-print-page"
              data-border-hidden={
                borderHidden(
                  sheet,
                  i - (layout.sections?.starts[layout.sections.sheets[i]?.section ?? 0] ?? 0),
                ) || undefined
              }
              role="group"
              aria-label={`Page ${i + 1}`}
            >
              <style>{`@page sheet-${i} { size: ${sheet.width}pt ${sheet.height}pt; margin: 0; }`}</style>
              <ColumnRules page={sheet} layout={layout} number={i} />
              <PageLineNumbers page={sheet} layout={layout} number={i} />
              <div className="doc-text" data-columns={(sheet.columns?.count ?? 1) > 1 || undefined}>
                <DrawingFlow body={index} layout={layout}>
                  <FieldPage value={i}>{pieces}</FieldPage>
                </DrawingFlow>
                <Endnotes drawing={drawing} />
              </div>
              {pageMargins(drawing, fields, i)}
              <Footnotes drawing={drawing} />
            </div>
          );
        })}
      </DocumentFields>
    </ReviewAppearance>
  );
  return (
    <>
      {createPortal(
        <section
          className="print-root doc-print"
          data-capture={capture}
          aria-hidden={capture !== undefined || undefined}
          aria-label="Printable document"
          style={pageStyles(page)}
        >
          <style>{`@page usual-document { size: ${page.width}pt ${page.height}pt; margin: 0; }`}</style>
          {paper}
        </section>,
        document.body,
      )}
      {mode && (
        <PrintPreview mode={mode} name={name} close={close} page={page}>
          {paper}
        </PrintPreview>
      )}
    </>
  );
}

function PrintPreview({
  mode,
  name,
  close,
  page,
  children,
}: {
  mode: PrintMode;
  name: string;
  close: () => void;
  page: DocPage;
  children: ReactNode;
}) {
  const modal = useRef<HTMLDialogElement>(null);
  const editor = useEditorInstance();

  useLayoutEffect(() => {
    const dialog = modal.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);

  function dismiss() {
    modal.current?.close();
    close();
  }

  return (
    <dialog
      ref={modal}
      className="doc-print-preview"
      aria-label="Print Preview"
      onCancel={(event) => {
        event.preventDefault();
        dismiss();
      }}
    >
      <header className="doc-print-toolbar">
        <h2>Print Preview</h2>
        {mode === 'pdf' && <p>Click Print, then choose “Save as PDF” as the destination.</p>}
        <div>
          <button type="button" className="x-btn" onClick={dismiss}>
            Close
          </button>
          <button
            type="button"
            className="x-btn doc-print-button"
            onClick={() => printDocument(name, editor)}
          >
            Print
          </button>
        </div>
      </header>
      <section
        className="doc-print-preview-pages"
        aria-label="Preview pages"
        style={pageStyles(page)}
      >
        {children}
      </section>
    </dialog>
  );
}
