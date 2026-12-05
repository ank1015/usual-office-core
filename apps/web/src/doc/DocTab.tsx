import './doc.css';

import type { ParagraphList } from '@usual-office/core';
import { useEffect, useMemo } from 'react';

import { TaskPaneHost } from '../editor/ribbon/hosts.tsx';
import { useEditor } from '../editor/editor.tsx';
import { copied, fragmentText } from './clipboard.ts';
import { DocEditor } from './DocEditor.tsx';
import { DocRibbon } from './DocRibbon.tsx';
import { docView, openPrintPreview, setDocView, setZoom, useDocView, zoomOf } from './docState.ts';
import { DocStatus } from './DocStatus.tsx';
import { FindPane } from './FindPane.tsx';
import { openFindPane, useFind } from './findState.ts';
import { openReplace } from './ReplaceDialog.tsx';
import { selectionMarks, selectionParagraphs } from './edits.ts';
import { collapsed, samePlace, stylesByName, textOf } from './model.ts';
import type { DocRibbonActions, DocRibbonState, DocTextActions, ListState } from './ribbonState.ts';
import { countWords } from './words.ts';

/** The styles the gallery shows, in its order (DOCS-STYLE-001). */
const GALLERY = [
  'Normal',
  'No Spacing',
  'Heading 1',
  'Heading 2',
  'Heading 3',
  'Title',
  'Subtitle',
  'Quote',
];

const nothing = () => undefined;
const NO_ACTIONS: DocTextActions = {
  undo: nothing,
  redo: nothing,
  paste: nothing,
  formatPainter: nothing,
  changeCase: nothing,
  cut: nothing,
  copy: nothing,
  setFont: nothing,
  setSize: nothing,
  stepSize: nothing,
  clearFormatting: nothing,
  toggleMark: nothing,
  toggleScript: nothing,
  setHighlight: nothing,
  setColor: nothing,
  toggleBullets: nothing,
  setBullet: nothing,
  toggleNumbering: nothing,
  setNumbering: nothing,
  indent: nothing,
  setAlign: nothing,
  setLineSpacing: nothing,
  spaceBefore: nothing,
  spaceAfter: nothing,
  setStyle: nothing,
  selectAll: nothing,
};

function withoutLevel(list: ParagraphList): ListState {
  const { level: _, ...rest } = list;
  return rest;
}

export function DocTabRibbon() {
  const editor = useEditor();
  const view = useDocView();
  const { index, selection, pending } = view;
  const styles = useMemo(() => stylesByName(view.styles), [view.styles]);
  const gallery = useMemo(
    () => GALLERY.flatMap((name) => view.styles.filter((s) => s.name === name)),
    [view.styles],
  );
  const state: DocRibbonState = useMemo(() => {
    const at = selection;
    const ready =
      index !== undefined &&
      at !== undefined &&
      index.has(at.focus.paragraph) &&
      index.has(at.anchor.paragraph);
    const chosen =
      ready && pending !== undefined && samePlace(pending.place, at.focus)
        ? pending.marks
        : undefined;
    const marks = ready ? selectionMarks(index, styles, at, chosen) : undefined;
    const paragraphs = ready ? selectionParagraphs(index, styles, at) : undefined;
    const list = paragraphs?.list;
    return {
      canUndo: editor.canUndo,
      canRedo: editor.canRedo,
      canCopy: ready && !collapsed(at),
      font: marks?.font,
      size: marks?.size,
      color: marks?.color,
      painting: view.painting,
      bold: marks?.bold,
      italic: marks?.italic,
      underline: marks?.underline,
      strike: marks?.strike,
      script: marks?.script,
      align: paragraphs?.align,
      list: list === undefined || list === null ? list : withoutLevel(list),
      style: paragraphs?.style,
      lineSpacing: paragraphs?.lineSpacing,
      spaceBefore: paragraphs?.spaceBefore,
      spaceAfter: paragraphs?.spaceAfter,
      styles: gallery,
    };
  }, [editor.canUndo, editor.canRedo, index, selection, pending, styles, gallery, view.painting]);
  const actions: DocRibbonActions = useMemo(
    () => ({ ...(view.actions ?? NO_ACTIONS), find: openFindPane, replace: openReplace }),
    [view.actions],
  );
  return <DocRibbon state={state} actions={actions} />;
}

/**
 * Ctrl+F and Ctrl+H (⌘+Shift+H too, as ⌘+H hides the app on a Mac) wherever the keyboard is
 * in the editor, as the browser would find in the page itself (DOCS-FIND-001).
 */
function useDocKeys() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || !(e.ctrlKey || e.metaKey) || e.altKey) return;
      const key = e.key.toLowerCase();
      if (
        (e.metaKey && !e.shiftKey && key === '8') ||
        (e.ctrlKey && e.shiftKey && (e.code === 'Digit8' || key === '*' || key === '8'))
      ) {
        e.preventDefault();
        setDocView({ showMarks: !docView().showMarks });
      } else if (key === 'p' && !e.shiftKey) {
        e.preventDefault();
        openPrintPreview('print');
      } else if (docView().reader || docView().printMode) {
        return;
      } else if (key === 'f' && !e.shiftKey) {
        e.preventDefault();
        openFindPane();
      } else if (key === 'h') {
        e.preventDefault();
        openReplace();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
}

export function DocTabBody() {
  const editor = useEditor();
  const { pane } = useFind();
  useDocKeys();
  return (
    <div className="doc-body">
      {pane ? <FindPane /> : null}

      <DocEditor key={`${editor.documentId}`} />
      <TaskPaneHost />
    </div>
  );
}

export function DocTabStatus() {
  const { documentId } = useEditor();
  const view = useDocView();
  const { index, selection } = view;
  const body = view.parts?.body() ?? index;
  const words = useMemo(
    () => (body === undefined ? 0 : countWords(body.paragraphs.map(textOf).join('\n'))),
    [body],
  );
  const selected = useMemo(() => {
    if (index === undefined || selection === undefined || collapsed(selection)) return undefined;
    if (!index.has(selection.anchor.paragraph) || !index.has(selection.focus.paragraph))
      return undefined;
    return countWords(fragmentText(copied(index, selection)));
  }, [index, selection]);
  return (
    <DocStatus
      page={Math.min(view.page, view.pages)}
      pages={view.pages}
      words={words}
      selectedWords={selected}
      zoom={zoomOf(view, documentId)}
      separatePages={view.separatePages}
      fitted={view.zoomFit === 'width'}
      onFit={() => view.fit?.('width')}
      onZoom={(percent) => setZoom(documentId, percent)}
    />
  );
}
