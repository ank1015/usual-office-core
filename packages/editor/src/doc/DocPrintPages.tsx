import { positionDrawings } from './picture/DrawingFlow.tsx';
import type { DocPage } from '@usual-office/core/docs';
import type { DocTableStyle } from '@usual-office/core/docs';
import { memo, type ReactNode, useLayoutEffect, useRef, useState } from 'react';
import { createPortal, flushSync } from 'react-dom';

import type { PrintMode } from './docState.ts';
import { printDocument, printingEditor } from './print.ts';
import { useEditorInstance, usePortalRoot } from '../host.tsx';
import { usePdfCapture, usePdfOpen } from '../file/pdfState.ts';
import { pageStyles } from './DocPages.tsx';
import { DocumentPaper } from './DocumentPaper.tsx';

import { type DocIndex, type Styles } from './model.ts';
import { type PageLayout } from './Piece.tsx';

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
  const place = usePortalRoot();
  useLayoutEffect(() => {
    place
      .querySelectorAll<HTMLElement>('.doc-print-page')
      .forEach((el) => positionDrawings(el, index, 1));
  });
  const paper = (
    <DocumentPaper
      index={index}
      tableStyles={tableStyles}
      styles={styles}
      layout={layout}
      page={page}
    />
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
        place,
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
