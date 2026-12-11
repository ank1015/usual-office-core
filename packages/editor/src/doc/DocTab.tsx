import { useListedStyles } from './styleSelection.ts';
import './doc.css';

import type { Paragraph, ParagraphList } from '@usual-office/core';
import { memo, useCallback, useEffect, useMemo, useState } from 'react';

import { TaskPaneHost } from '../editor/ribbon/hosts.tsx';
import { useEditorFocus } from '../editor/editorFocus.ts';
import { copied, fragmentText } from './clipboard.ts';
import { useFileInfo } from '../editor/fileInfo.ts';
import { matchShortcut } from '../editor/shortcuts.ts';
import { openDialog } from '../editor/ribbon/hosts.tsx';
import { stepZoom } from './zoom.ts';
import { GoToDialog } from './ShortcutDialogs.tsx';
import { openKeyboardShortcuts } from './help/KeyboardShortcuts.tsx';
import { cycleFocus, RibbonKeyTips } from './ShortcutFocus.tsx';
import { openWordCount } from './DocReviewView.tsx';
import { DocEditor } from './DocEditor.tsx';
import { DocRibbon } from './DocRibbon.tsx';
import {
  docView,
  openPrintPreview,
  sameValues,
  setDocView,
  setZoom,
  useDocView,
} from './docState.ts';
import { DocStatus } from './DocStatus.tsx';
import { FindPane } from './FindPane.tsx';
import { useFocusView } from './focusView.ts';
import { FocusExit } from '../editor/FocusExit.tsx';
import { openFindPane, useFind } from './findState.ts';
import { openReplace } from './ReplaceDialog.tsx';
import { selectionMarks, selectionParagraphs } from './edits.ts';
import { collapsed, samePlace, stylesByName, textOf } from './model.ts';
import type { DocRibbonActions, DocRibbonState, DocTextActions, ListState } from './ribbonState.ts';
import { countWords } from './words.ts';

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

function sameFormatting(a: DocRibbonState, b: DocRibbonState) {
  return (Object.keys(a) as (keyof DocRibbonState)[]).every((k) =>
    k === 'list' ? JSON.stringify(a.list) === JSON.stringify(b.list) : a[k] === b[k],
  );
}
export const DocTabRibbon = memo(function DocTabRibbon({
  canUndo,
  canRedo,
}: Pick<DocRibbonState, 'canUndo' | 'canRedo'>) {
  const styleList = useDocView((v) => v.styles);
  const styles = useMemo(() => stylesByName(styleList), [styleList]);
  const gallery = useListedStyles('Recommended');
  const state = useDocView<DocRibbonState>(({ index, selection: at, pending, painting }) => {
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
      canUndo,
      canRedo,
      canCopy: ready && !collapsed(at),
      font: marks?.font,
      size: marks?.size,
      color: marks?.color,
      painting,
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
  }, sameFormatting);
  const textActions = useDocView((v) => v.actions);
  const actions: DocRibbonActions = useMemo(
    () => ({ ...(textActions ?? NO_ACTIONS), find: openFindPane, replace: openReplace }),
    [textActions],
  );
  return <DocRibbon state={state} actions={actions} />;
});

function useDocKeys() {
  const file = useFileInfo();
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing) return;
      const entry = matchShortcut(event, 'global');
      if (!entry) return;
      const view = docView();
      if (!view.documentId) return;
      if (entry.command === 'save') {
        event.preventDefault();
        file?.saveNow();
        return;
      }
      if (document.querySelector('dialog[open]') || view.reader || view.printMode) return;
      switch (entry.command) {
        case 'print':
          openPrintPreview('print');
          break;
        case 'marks':
          setDocView({ showMarks: !view.showMarks });
          break;
        case 'find':
          openFindPane();
          break;
        case 'replace':
          openReplace();
          break;
        case 'search':
          document
            .querySelector<HTMLInputElement>('[aria-label="Search for tools, help, and more"]')
            ?.focus();
          break;
        case 'zoomIn':
        case 'zoomOut':
          setZoom(stepZoom(view.zoom, entry.command === 'zoomIn' ? 1 : -1));
          break;
        case 'actualSize':
          setZoom(100);
          break;
        case 'fit':
          view.fit?.('width');
          break;
        case 'focusNext':
        case 'focusPrevious':
          cycleFocus(entry.command === 'focusPrevious');
          break;
        case 'wordCount':
          openWordCount();
          break;
        case 'goTo':
          view.finder?.selection();
          openDialog((close) => <GoToDialog close={close} />);
          break;
        case 'shortcuts':
          openKeyboardShortcuts();
          break;
        default:
          return;
      }
      event.preventDefault();
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [file]);
}

export const DocTabBody = memo(function DocTabBody({ pending }: { pending: boolean }) {
  const focusEditor = useEditorFocus();
  const { pane } = useFind();
  const focus = useFocusView();
  useDocKeys();
  return (
    <div className="doc-body" inert={pending} aria-hidden={pending || undefined}>
      <RibbonKeyTips />
      {pane && !focus ? <FindPane /> : null}

      <DocEditor />
      {focus ? <FocusExit label="Exit Focus" focus={focusEditor} /> : <TaskPaneHost />}
    </div>
  );
});

const paragraphWordsCache = new WeakMap<Paragraph, number>();
function totalWordsOf(paragraphs: readonly Paragraph[]): number {
  let total = 0;
  for (const p of paragraphs) {
    let n = paragraphWordsCache.get(p);
    if (n === undefined) {
      n = countWords(textOf(p));
      paragraphWordsCache.set(p, n);
    }
    total += n;
  }
  return total;
}

const DEFER_WORD_COUNT_THRESHOLD = 200;

export const DocTabStatus = memo(function DocTabStatus() {
  const { page, pages, zoom, separatePages, fitted, index, body, selection } = useDocView(
    (v) => ({
      page: v.page,
      pages: v.pages,
      zoom: v.zoom,
      separatePages: v.separatePages,
      fitted: v.zoomFit === 'width',
      index: v.index,
      // The body as drawn: `parts.body()` reads the engine again between an edit and its drawing.
      body: v.body ?? v.index,
      selection: v.selection,
    }),
    sameValues,
  );
  const onFit = useCallback(() => docView().fit?.('width'), []);
  const large = (body?.paragraphs.length ?? 0) >= DEFER_WORD_COUNT_THRESHOLD;
  const [deferredWords, setDeferredWords] = useState<{
    body: typeof body;
    count: number;
  }>(() => ({ body, count: body ? totalWordsOf(body.paragraphs) : 0 }));
  useEffect(() => {
    if (!body || !large) return;
    const timer = setTimeout(() => {
      setDeferredWords({ body, count: totalWordsOf(body.paragraphs) });
    }, 150);
    return () => clearTimeout(timer);
  }, [body, large]);
  const words = useMemo(
    () => (body === undefined ? 0 : large ? deferredWords.count : totalWordsOf(body.paragraphs)),
    [body, large, deferredWords.count],
  );
  const selected = useMemo(() => {
    if (index === undefined || selection === undefined || collapsed(selection)) return undefined;
    if (!index.has(selection.anchor.paragraph) || !index.has(selection.focus.paragraph))
      return undefined;
    return countWords(fragmentText(copied(index, selection)));
  }, [index, selection]);
  return (
    <DocStatus
      page={Math.min(page, pages)}
      pages={pages}
      words={words}
      selectedWords={selected}
      zoom={zoom}
      separatePages={separatePages}
      fitted={fitted}
      onFit={onFit}
      onZoom={setZoom}
    />
  );
});
