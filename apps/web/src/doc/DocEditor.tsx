// A document's text, edited as in Word (decision 0029, DOCS-EDIT): its paragraphs drawn over
// its pages (`DocPages.tsx`) in one element the browser edits (`contenteditable`), each in
// pieces, one a page (`layout.ts`), its runs as spans (`Piece.tsx`). Nothing typed changes the
// DOM itself: each thing done is caught before the browser does it and made operations, applied
// through the editor's `apply`, one change each (`controller.ts`), and the paragraphs it
// changed are drawn again. What a keyboard in another language composes is the exception: the
// browser draws it as it is composed, and it is put in the document when it is done.

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';

import { useEditor } from '../sheet/editor.tsx';
import { DocController, readDoc } from './controller.ts';
import { setDocView, setZoom, useDocView, zoomOf } from './docState.ts';
import { ReviewLayer } from './review/ReviewLayer.tsx';
import { ReviewAppearance, reviewPeople } from './review/appearance.ts';
import { usePeers, usePresenceLink } from '../sheet/presence/presence.tsx';
import { reviewAuthor } from './review/author.ts';
import { TextMenu } from './TextMenu.tsx';
import { DocPages } from './DocPages.tsx';
import { textColumns } from './columns.ts';
import { DocRuler } from './DocRuler.tsx';
import { DocPrintPages } from './DocPrintPages.tsx';
import { ImmersiveReader } from './ImmersiveReader.tsx';
import { readCellValues } from './insert/cellValues.ts';
import { TableGrid } from './table/grid.ts';
import { DocIndex, shownParagraph, styleOf, stylesByName } from './model.ts';
import { FindMarks } from './FindMarks.tsx';
import { PeerMarks } from './PeerMarks.tsx';
import { PAGE_GAP, pixels } from './pages.ts';
import { PictureEditing } from './picture/Picture.tsx';
import { fitZoom } from './zoom.ts';
import { type PageLayout } from './Piece.tsx';
import { surfaceAt, allParagraphs } from './parts/indexes.ts';
import { DocumentText } from './parts/DocumentText.tsx';
import { marginName } from './parts/Surfaces.tsx';
import './parts/parts.css';

const NOT_LAID_OUT: PageLayout = { pieces: new Map(), pages: 1, splitParagraphs: new Map() };

export function DocEditor() {
  const editor = useEditor();
  const { workbook, sheet, version, position, onTravel, onReceive, keyboard } = editor;
  const view = useDocView();
  const link = usePresenceLink();
  const peers = usePeers();
  const self = link?.peers.self;
  const appearance = useMemo(
    () => ({ markup: view.markup, person: reviewPeople(peers, self) }),
    [view.markup, peers, self],
  );
  const zoom = zoomOf(view, sheet);
  const scale = zoom / 100;
  const canvas = useRef<HTMLDivElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const flow = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);

  const [layout, setLayout] = useState(NOT_LAID_OUT);
  const [frozen, setFrozen] = useState<DocIndex | undefined>(undefined);
  // How many times each paragraph was drawn again from scratch (its pieces' `key`).
  const [redrawn, setRedrawn] = useState<ReadonlyMap<string, number>>(new Map());
  const [layoutRefresh, setLayoutRefresh] = useState(0);
  const [control] = useState(
    () =>
      new DocController({
        setLayout,
        setFrozen,
        redraw: (id) => setRedrawn((old) => new Map(old).set(id, (old.get(id) ?? 0) + 1)),
        refresh: () => setLayoutRefresh((n) => n + 1),
      }),
  );

  const liveIndex = useMemo(() => {
    const doc = version >= 0 ? readDoc({ workbook, sheet }) : undefined;
    if (doc === undefined) return undefined;
    const index = new DocIndex(doc);
    // Include projected rows in page flow, while keeping their paragraphs outside the editing index.
    for (const block of doc.blocks) {
      if (block.kind === 'sheetTable')
        index.tables.set(block.id, new TableGrid(workbook.docSheetTable(sheet, block.id)));
    }
    return index;
  }, [workbook, sheet, version]);
  // Only the drawing freezes. Peer changes still rebase the composing selection on live text.
  const index = frozen ?? liveIndex;
  const doc = index?.doc;
  const cellValues = useMemo(
    () => readCellValues(workbook, sheet, index ? allParagraphs(index).paragraphs : []),
    [workbook, sheet, index],
  );
  const styleList = useMemo(() => workbook.docStyles(), [workbook]);
  const tableStyles = useMemo(() => workbook.docTableStyles(), [workbook]);
  const styles = useMemo(() => stylesByName(styleList), [styleList]);

  const selected = view.sheet === sheet ? view.selection : undefined;
  const surface = surfaceAt(index, selected?.focus.paragraph);
  const part = surface?.part;
  const margin = part && 'margin' in part ? part.margin : undefined;
  const marginPage = Math.min(view.marginPage, layout.pages) - 1;
  const activeSurface =
    part && 'note' in part ? part.note.id : margin ? marginName(margin, marginPage) : undefined;
  const editingIndex = surface?.index ?? index;
  useLayoutEffect(() => {
    control.update({
      author: () => reviewAuthor(link),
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
    if (!document.activeElement?.closest('.doc-find')) control.focusText();
    return detach;
  }, [control, activeSurface]);
  useLayoutEffect(() => control.takeKeyboard(keyboard), [control, keyboard]);
  useLayoutEffect(() => control.open(sheet, position), [control, sheet, position]);
  useLayoutEffect(() => {
    setDocView({
      actions: control.actions,
      finder: control.finder,
      pickPicture: control.pickPicture,
      parts: control.parts,
      body: index,
      index: editingIndex,
      styles: styleList,
    });
  }, [control, index, editingIndex, styleList]);
  const paperWidth = doc?.page.width;
  const paperHeight = doc?.page.height;
  useLayoutEffect(() => {
    setDocView({
      fit: (axis) => {
        const viewport = canvas.current;
        if (viewport === null || paperWidth === undefined || paperHeight === undefined) return;
        const ruler = viewport.querySelector('.doc-ruler-bar');
        const height = viewport.clientHeight - (ruler?.getBoundingClientRect().height ?? 0);
        const width = fitZoom(viewport.clientWidth - 2, pixels(paperWidth));
        const onePage = fitZoom(height - PAGE_GAP * 2 - 2, pixels(paperHeight));
        setZoom(sheet, axis === 'width' ? width : Math.min(onePage, width));
      },
    });
  }, [paperWidth, paperHeight, sheet]);
  useEffect(() => onTravel(control.travelled), [control, onTravel]);
  useEffect(() => onReceive(control.received), [control, onReceive]);

  // The pages laid out after each drawing (DOCS-PAGE-002), until they settle.
  useLayoutEffect(
    () =>
      control.layOut({
        index,
        styles,
        scale,
        layout,
        layoutRefresh,
        markup: view.markup,
        redrawn,
        flowRoot: flow.current,
        cellValues,
      }),
    [control, index, styles, scale, layout, layoutRefresh, redrawn, cellValues, view.markup],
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

  if (doc === undefined || index === undefined) return null;
  const drawing = {
    body: index,
    tableStyles,
    cellValues,
    selected,
    selectedSheetTable: view.sheetTable,
    styles,
    layout,
    commands: control.parts,
    redrawn,
    active: part,
    marginPage,
  };
  const active = editingIndex?.paragraph(selected?.focus.paragraph ?? '');
  const caret = selected?.focus;
  const at =
    caret && layout.pieces.get(caret.paragraph)?.findLast((piece) => piece.from <= caret.at);
  const col = at?.column === undefined ? undefined : textColumns(doc.page)[at.column];
  const rulerPage = col
    ? {
        ...doc.page,
        margins: {
          ...doc.page.margins,
          left: doc.page.margins.left + col.left,
          right: doc.page.width - doc.page.margins.left - col.left - col.width,
        },
      }
    : doc.page;
  const indents =
    active === undefined ? undefined : shownParagraph(styleOf(styles, active), active);
  return (
    <ReviewAppearance value={appearance}>
      <DocPages
        layout={layout}
        pages={layout.pages}
        zoom={zoom}
        page={doc.page}
        contentRef={content}
        canvasRef={canvas}
        ruler={
          <>
            {margin && (
              <div className="doc-close-margin">
                <button type="button" onClick={() => control.parts.close()}>
                  Close Header and Footer
                </button>
              </div>
            )}
            {view.ruler && indents !== undefined ? (
              <DocRuler
                page={rulerPage}
                scale={scale}
                indents={indents}
                onIndent={control.rulerIndent}
              />
            ) : null}
          </>
        }
      >
        <PictureEditing value={control.pictureEditing}>
          <DocumentText drawing={drawing} part={part} bodyRef={root} flowRef={flow} />
        </PictureEditing>
        <ReviewLayer content={content} index={index} scale={scale} />
        <PeerMarks root={root} index={index} layout={layout} scale={scale} />
        <FindMarks root={content} index={index} layout={layout} />
      </DocPages>
      <TextMenu content={content} actions={control.actions} />
      <DocPrintPages
        tableStyles={tableStyles}
        index={index}
        styles={styles}
        layout={layout}
        page={doc.page}
        cellValues={cellValues}
      />
      {view.reader ? (
        <ImmersiveReader
          index={index}
          styles={styles}
          close={() => {
            setDocView({ reader: false });
            control.focusText();
          }}
        />
      ) : null}
    </ReviewAppearance>
  );
}
