// A document's text, edited as in Word (decision 0029, DOCS-EDIT): its paragraphs drawn over
// its pages (`DocPages.tsx`) in one element the browser edits (`contenteditable`), each in
// pieces, one a page (`layout.ts`), its runs as spans (`Piece.tsx`). Nothing typed changes the
// DOM itself: each thing done is caught before the browser does it and made operations, applied
// through the editor's `apply`, one change each (`controller.ts`), and the paragraphs it
// changed are drawn again. What a keyboard in another language composes is the exception: the
// browser draws it as it is composed, and it is put in the document when it is done.

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';

import { useFileInfo } from '../editor/fileInfo.ts';
import { useEditor } from '../editor/editor.tsx';
import { DocController, readDoc } from './controller.ts';
import { sameValues, useDocView, type ZoomFit, useDocState } from './docState.ts';
import { useEditorInstance } from '../host.tsx';
import { ReviewLayer } from './review/ReviewLayer.tsx';
import { ReviewAppearance, person } from './review/appearance.ts';
import { originalView } from './review/original.ts';
import { reviewAuthor } from './review/author.ts';
import { fontMetricsRevision } from './lineMetrics.ts';
import { FormattingMarks, FontMetricsRevision } from './Piece.tsx';
import { PasteOptions } from './PasteOptions.tsx';
import { CellSpelling, useSpelling } from './proofing/useSpelling.ts';
import { TextMenu } from './TextMenu.tsx';
import { sectionsOf, sectionOf } from './sections.ts';
import { DocPages } from './DocPages.tsx';
import { textColumns } from './columns.ts';
import { DocRuler } from './DocRuler.tsx';
import { DocPrintPages } from './DocPrintPages.tsx';
import { ImmersiveReader } from './ImmersiveReader.tsx';

import {
  collapsed,
  DocIndex,
  LINE_SEPARATOR,
  shownParagraph,
  styleOf,
  stylesByName,
} from './model.ts';
import { FindMarks } from './FindMarks.tsx';
import { DocPeerMarks, useDocSelection } from './presence.tsx';
import { PAGE_GAP, pixels } from './pages.ts';
import { PictureEditing } from './picture/Picture.tsx';
import { FIT_MARGIN, fitZoom, stepZoom } from './zoom.ts';
import { type PageLayout } from './Piece.tsx';
import { surfaceAt } from './parts/indexes.ts';
import { DocumentText } from './parts/DocumentText.tsx';
import { marginName } from './parts/Surfaces.tsx';
import { useDocumentFonts } from './useDocumentFonts.ts';
import './parts/parts.css';
import { StylePreview } from './parts/ParagraphPieces.tsx';
import { previewParagraphs } from './styleSelection.ts';
import { deepActiveElement } from '../shadow.ts';

// Shared by every editor on the page: kept by document, which is content.
const styleCache = new WeakMap<
  import('@usual-office/core/docs').Document,
  {
    stylesRef: unknown;
    defaultsRef: unknown;
    key: string;
    styles: ReturnType<import('@usual-office/core/docs').Document['docStyles']>;
  }
>();
function readStyleList(
  model: import('@usual-office/core/docs').Document,
  stylesRef: unknown,
  defaultsRef: unknown,
) {
  const cached = styleCache.get(model);
  if (cached && cached.stylesRef === stylesRef && cached.defaultsRef === defaultsRef)
    return cached.styles;
  const key = JSON.stringify([stylesRef, defaultsRef]);
  if (cached?.key === key) {
    cached.stylesRef = stylesRef;
    cached.defaultsRef = defaultsRef;
    return cached.styles;
  }
  const styles = model.docStyles();
  styleCache.set(model, { stylesRef, defaultsRef, key, styles });
  return styles;
}
const NOT_LAID_OUT: PageLayout = { pieces: new Map(), pages: 1, splitParagraphs: new Map() };

export function DocEditor() {
  const docState = useDocState();
  const instance = useEditorInstance();
  const editor = useEditor();
  const file = useFileInfo();
  const workbook = file?.book;
  const name = file?.name ?? 'Document';
  const { model, documentId, version, position, onTravel, keyboard } = editor;
  const view = useDocView(
    (v) => ({
      markup: v.markup,
      hiddenMarkup: v.hiddenMarkup,
      zoom: v.zoom,
      documentId: v.documentId,
      pendingFont: v.documentId === documentId ? (v.pending?.marks.font ?? undefined) : undefined,
      selection: v.documentId === documentId ? v.selection : undefined,
      previewStyle: v.previewStyle,
      marginPage: v.marginPage,
      marginSection: v.marginSection,
      separatePages: v.separatePages,
      ruler: v.ruler,
      showMarks: v.showMarks,
      pasteOptions: v.pasteOptions,
      printMode: v.printMode,
      reader: v.reader,
    }),
    sameValues,
  );
  useLayoutEffect(() => {
    docState.set({ documentName: name, workbook });
  }, [name, workbook, docState]);
  useDocSelection(docState, instance, documentId);
  const textMarkup =
    view.markup === 'All Markup' && view.hiddenMarkup.includes('Insertions and Deletions')
      ? 'No Markup'
      : view.markup;
  const appearance = useMemo(
    () => ({ markup: view.markup, textMarkup, person }),
    [view.markup, textMarkup],
  );
  const zoom = view.zoom;
  const scale = zoom / 100;
  const canvas = useRef<HTMLDivElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const flow = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const spelling = useSpelling(content);

  const [layout, setLayout] = useState(NOT_LAID_OUT);
  const [frozen, setFrozen] = useState<DocIndex | undefined>(undefined);
  // How many times each paragraph was drawn again from scratch (its pieces' `key`).
  const [redrawn, setRedrawn] = useState<ReadonlyMap<string, number>>(new Map());
  const [layoutRefresh, setLayoutRefresh] = useState(0);
  const [control] = useState(
    () =>
      new DocController({
        docState,
        editor: instance,
        setLayout,
        setFrozen,
        redraw: (id) => setRedrawn((old) => new Map(old).set(id, (old.get(id) ?? 0) + 1)),
        refresh: () => setLayoutRefresh((n) => n + 1),
      }),
  );

  const liveIndex = useMemo(() => {
    const doc = version >= 0 ? readDoc({ model, documentId }) : undefined;
    if (doc === undefined) return undefined;
    return new DocIndex(doc);
  }, [model, documentId, version]);
  // Keep the composing text in the DOM until the input method commits it.
  const index = frozen ?? liveIndex;
  const display = useMemo(
    () => (view.markup === 'Original' && index ? originalView(model, index) : index),
    [view.markup, model, index],
  );
  const doc = display?.doc;

  const styleList = useMemo(
    () => readStyleList(model, doc?.styles, doc?.styleDefaults),
    [model, doc?.styles, doc?.styleDefaults],
  );
  const tableStyles = useMemo(() => model.docTableStyles(), [model]);
  const styles = useMemo(() => stylesByName(styleList), [styleList]);
  useDocumentFonts(liveIndex, styles, view.pendingFont);

  const selected = view.selection;
  const surface = surfaceAt(index, selected?.focus.paragraph);
  const preview = useMemo(
    () => previewParagraphs(surface?.index ?? index, selected, styles, view.previewStyle),
    [index, surface?.index, selected, styles, view.previewStyle],
  );
  const part = surface?.part;
  const margin = part && 'margin' in part ? part.margin : undefined;
  const marginPage = Math.min(view.marginPage, layout.pages) - 1;
  const activeSurface =
    part && 'box' in part
      ? part.box
      : part && 'note' in part
        ? part.note.kind + ':' + part.note.id
        : margin
          ? marginName(margin, marginPage)
          : undefined;
  const editingIndex = surface?.index ?? index;
  useLayoutEffect(() => {
    control.update({
      author: reviewAuthor,
      editor,
      liveIndex,
      styles,
      page: doc?.page,
    });
  });
  useLayoutEffect(() => {
    const target = activeSurface
      ? content.current?.querySelector<HTMLDivElement>('[data-active-surface]')
      : root.current;
    const detach = control.attach(target ?? null, content.current, canvas.current);
    if (!deepActiveElement()?.closest('.doc-find')) control.focusText();
    return detach;
  }, [control, activeSurface]);
  useLayoutEffect(() => control.takeKeyboard(keyboard), [control, keyboard]);
  useLayoutEffect(() => control.open(documentId, position), [control, documentId, position]);
  useLayoutEffect(() => {
    docState.set({
      actions: control.actions,
      finder: control.finder,
      pictureEditing: control.pictureEditing,
      pickPicture: control.pickPicture,
      parts: control.parts,
      body: index,
      index: editingIndex,
      styles: styleList,
    });
  }, [control, index, editingIndex, styleList, docState]);
  const hasPage = doc !== undefined;
  const pageGap = view.separatePages ? PAGE_GAP : 0;
  const { ruler: rulerVisible } = view;
  const paperWidth = doc?.page.width;
  const paperHeight = doc?.page.height;
  useLayoutEffect(() => {
    const viewport = canvas.current;
    if (!viewport || paperWidth === undefined || paperHeight === undefined) return;
    const pageWidth = pixels(paperWidth);
    const pageHeight = pixels(paperHeight);
    function fit(mode: ZoomFit) {
      if (!viewport) return;
      const ruler = rulerVisible ? viewport.querySelector('.doc-ruler-bar') : null;
      const height = viewport.clientHeight - (ruler?.getBoundingClientRect().height ?? 0);
      const inset = pageGap * 2;
      const width = fitZoom(viewport.clientWidth - 2 - FIT_MARGIN * 2, pageWidth);
      const target = mode === 'multiple' ? pageHeight * 2 + pageGap : pageHeight;
      const byHeight = fitZoom(height - inset - 2, target);
      docState.setZoom(mode === 'width' ? width : Math.min(byHeight, width), mode);
    }
    function refit() {
      const mode = docState.view().zoomFit;
      if (mode) fit(mode);
    }
    docState.set({ fit });
    const observer = new ResizeObserver(refit);
    observer.observe(viewport);
    refit();
    return () => observer.disconnect();
  }, [paperWidth, paperHeight, pageGap, rulerVisible, docState]);
  useEffect(() => {
    const viewport = canvas.current;
    if (!viewport || !hasPage) return;
    function wheel(event: WheelEvent) {
      if (!event.ctrlKey || event.deltaY === 0) return;
      event.preventDefault();
      const current = docState.view().zoom;
      docState.setZoom(stepZoom(current, event.deltaY < 0 ? 1 : -1));
    }
    viewport.addEventListener('wheel', wheel, { passive: false });
    return () => viewport.removeEventListener('wheel', wheel);
  }, [hasPage, docState]);
  useEffect(() => onTravel(control.travelled), [control, onTravel]);

  // The pages laid out after each drawing (DOCS-PAGE-002), until they settle.
  useLayoutEffect(
    () =>
      control.layOut({
        index: display,
        styles,
        scale,
        pageGap,
        layout,
        layoutRefresh,
        markup: textMarkup,
        showMarks: view.showMarks,
        redrawn,
        flowRoot: flow.current,
      }),
    [
      control,
      display,
      styles,
      scale,
      layout,
      layoutRefresh,
      redrawn,
      textMarkup,
      view.showMarks,
      pageGap,
    ],
  );
  useLayoutEffect(
    () => control.afterDrawing(selected, layout, index),
    [control, selected, layout, index],
  );

  // A distant scroll offset may only fit once pagination has drawn the later pages.
  const initialScroll = useRef(position.saved.scroll);
  useLayoutEffect(() => {
    const area = canvas.current;
    const saved = initialScroll.current;
    if (!area || !saved) return;
    area.scrollTo(saved.left, saved.top);
    if (area.scrollTop === saved.top || layout !== NOT_LAID_OUT) initialScroll.current = undefined;
  }, [layout]);
  useLayoutEffect(() => {
    const area = canvas.current;
    return () => {
      if (area) position.keep({ scroll: { left: area.scrollLeft, top: area.scrollTop } });
    };
  }, [position]);

  const active = editingIndex?.paragraph(selected?.focus.paragraph ?? '');
  // The browser draws a text selection itself. Only table highlights (band/cells or multi-cell
  // drag) and the extra caret after a terminal line break need the selection in the page tree.
  const drawnSelection =
    selected &&
    (selected.band ||
      selected.cells ||
      (!collapsed(selected) &&
        (index?.cells.has(selected.anchor.paragraph) ||
          index?.cells.has(selected.focus.paragraph))) ||
      layout.splitParagraphs.has(selected.focus.paragraph) ||
      active?.runs?.at(-1)?.text.endsWith(LINE_SEPARATOR))
      ? selected
      : undefined;
  const drawing = useMemo(
    () =>
      display && {
        body: display,
        tableStyles,
        selected: drawnSelection,
        styles,
        layout,
        commands: control.parts,
        redrawn,
        active: part,
        marginPage,
        marginSection: view.marginSection,
        pageGap,
      },
    [
      display,
      tableStyles,
      drawnSelection,
      styles,
      layout,
      control,
      redrawn,
      part,
      marginPage,
      view.marginSection,
      pageGap,
    ],
  );
  const sections = useMemo(() => (doc ? sectionsOf(doc) : undefined), [doc]);
  const closePrint = useCallback(() => {
    docState.set({ printMode: undefined });
    control.focusText();
  }, [control, docState]);
  const closeReader = useCallback(() => {
    docState.set({ reader: false });
    control.focusText();
  }, [control, docState]);
  const closeMargin = useCallback(() => control.parts.close(), [control]);
  const caret = selected?.focus;
  const at =
    caret && layout.pieces.get(caret.paragraph)?.findLast((piece) => piece.from <= caret.at);
  const currentPage =
    doc && sections
      ? (sections[
          margin
            ? (layout.sections?.sheets[marginPage]?.section ?? 0)
            : sectionOf(doc, caret?.paragraph)
        ]?.page ?? doc.page)
      : undefined;
  const col =
    currentPage && at?.column !== undefined ? textColumns(currentPage)[at.column] : undefined;
  const rulerPage = useMemo(
    () =>
      currentPage && col
        ? {
            ...currentPage,
            margins: {
              ...currentPage.margins,
              left: currentPage.margins.left + col.left,
              right: currentPage.width - currentPage.margins.left - col.left - col.width,
            },
          }
        : currentPage,
    [currentPage, col],
  );
  const indents = useMemo(
    () => (active === undefined ? undefined : shownParagraph(styleOf(styles, active), active)),
    [styles, active],
  );
  const rulerNode = useMemo(() => {
    const showRuler = view.ruler && indents !== undefined && rulerPage !== undefined;
    if (!margin && !showRuler) return null;
    return (
      <>
        {margin && (
          <div className="doc-close-margin">
            <button type="button" onClick={closeMargin}>
              Close Header and Footer
            </button>
          </div>
        )}
        {showRuler ? (
          <DocRuler
            page={rulerPage}
            scale={scale}
            indents={indents}
            tabStops={active?.tabStops}
            onIndent={control.rulerIndent}
          />
        ) : null}
      </>
    );
  }, [margin, closeMargin, view.ruler, indents, rulerPage, scale, active?.tabStops, control]);
  if (!doc || !index || !drawing || !sections) return null;
  return (
    <FontMetricsRevision value={fontMetricsRevision()}>
      <ReviewAppearance value={appearance}>
        <DocPages
          sections={sections}
          layout={layout}
          pages={layout.pages}
          zoom={zoom}
          page={doc.page}
          separatePages={view.separatePages}
          contentRef={content}
          canvasRef={canvas}
          ruler={rulerNode}
        >
          <PictureEditing value={control.pictureEditing}>
            <FormattingMarks value={view.showMarks}>
              <StylePreview value={preview}>
                <CellSpelling value={spelling.entries}>
                  <DocumentText drawing={drawing} part={part} bodyRef={root} flowRef={flow} />
                </CellSpelling>
              </StylePreview>
            </FormattingMarks>
          </PictureEditing>
          <ReviewLayer content={content} index={index} scale={scale} />
          <FindMarks root={content} index={index} layout={layout} />
          <DocPeerMarks content={content} documentId={documentId} scale={scale} layout={layout} />
          {view.pasteOptions && (
            <PasteOptions paste={view.pasteOptions} content={content} scale={scale} />
          )}
        </DocPages>
        <TextMenu content={content} actions={control.actions} spelling={spelling} />
        <DocPrintPages
          id={file?.id}
          mode={view.printMode}
          name={name}
          close={closePrint}
          tableStyles={tableStyles}
          index={index}
          styles={styles}
          layout={layout}
          page={doc.page}
        />
        {view.reader ? <ImmersiveReader index={index} styles={styles} close={closeReader} /> : null}
      </ReviewAppearance>
    </FontMetricsRevision>
  );
}
