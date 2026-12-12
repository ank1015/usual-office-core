import { useListedStyles } from './styleSelection.ts';
import './doc.css';

import type { Paragraph, ParagraphList } from '@usual-office/core/docs';
import { memo, useCallback, useEffect, useMemo, useState } from 'react';

import { TaskPaneHost } from '../editor/ribbon/hosts.tsx';
import { useEditorFocus } from '../editor/editorFocus.ts';
import { copied, fragmentText } from './clipboard.ts';
import { useFileInfo } from '../editor/fileInfo.ts';
import { isEventFor, useEditorInstance } from '../host.tsx';
import { documentKeyCommands, matchShortcut } from '../editor/shortcuts.ts';
import { keymapOf } from '../keymap/keymap.ts';
import { openDialog } from '../editor/ribbon/hosts.tsx';
import { stepZoom } from './zoom.ts';
import { GoToDialog } from './ShortcutDialogs.tsx';
import { openKeyboardShortcuts } from './help/KeyboardShortcuts.tsx';
import { cycleFocus, RibbonKeyTips } from './ShortcutFocus.tsx';
import { openWordCount } from './DocReviewView.tsx';
import { DocEditor } from './DocEditor.tsx';
import { DocRibbon } from './DocRibbon.tsx';
import { sameValues, useDocView, useDocState } from './docState.ts';
import { DocStatus } from './DocStatus.tsx';
import { FindPane } from './FindPane.tsx';
import { useFocusView } from './focusView.ts';
import { FocusExit } from '../editor/FocusExit.tsx';
import { useFind, useFinding } from './findState.ts';
import { openReplace } from './ReplaceDialog.tsx';
import { selectionMarks, selectionParagraphs } from './edits.ts';
import { collapsed, samePlace, stylesByName, textOf } from './model.ts';
import type { DocRibbonActions, DocRibbonState, DocTextActions, ListState } from './ribbonState.ts';
import { countWords } from './words.ts';
import { isBuiltIn } from '../extensions/registry.ts';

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
  const finding = useFinding();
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
  const editor = useEditorInstance();
  const actions: DocRibbonActions = useMemo(
    () => ({
      ...(textActions ?? NO_ACTIONS),
      find: finding.openPane,
      replace: () => openReplace(editor),
    }),
    [textActions, finding, editor],
  );
  return <DocRibbon state={state} actions={actions} />;
});

/** The document's keys: those pressed in this editor (`isEventFor`), not in another on the page. */
function useDocKeys() {
  const file = useFileInfo();
  const editor = useEditorInstance();
  const docState = useDocState();
  const finding = useFinding();
  // Its shortcuts, as commands the editor lists and a host may give other keys.
  useEffect(() => keymapOf(editor).provide('doc', { commands: documentKeyCommands }), [editor]);
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || !isEventFor(editor, event)) return;
      const entry = matchShortcut(event, 'global');
      if (!entry) return;
      const view = docState.view();
      if (!view.documentId) return;
      if (entry.command === 'save') {
        event.preventDefault();
        file?.saveNow();
        return;
      }
      if (editor.root.current?.querySelector('dialog[open]') || view.reader || view.printMode)
        return;
      // Find, Replace and Go To are the built-in Find's: a host's in its place has the keys.
      if (
        (entry.command === 'find' || entry.command === 'replace' || entry.command === 'goTo') &&
        !isBuiltIn(editor, 'usual-office.find')
      )
        return;
      switch (entry.command) {
        case 'print':
          docState.openPrintPreview('print');
          break;
        case 'marks':
          docState.set({ showMarks: !view.showMarks });
          break;
        case 'find':
          finding.openPane();
          break;
        case 'replace':
          openReplace(editor);
          break;
        case 'search':
          editor.root.current
            ?.querySelector<HTMLInputElement>('[aria-label="Search for tools, help, and more"]')
            ?.focus();
          break;
        case 'zoomIn':
        case 'zoomOut':
          docState.setZoom(stepZoom(view.zoom, entry.command === 'zoomIn' ? 1 : -1));
          break;
        case 'actualSize':
          docState.setZoom(100);
          break;
        case 'fit':
          view.fit?.('width');
          break;
        case 'focusNext':
        case 'focusPrevious':
          cycleFocus(editor, entry.command === 'focusPrevious');
          break;
        case 'wordCount':
          openWordCount(editor);
          break;
        case 'goTo':
          view.finder?.selection();
          openDialog((close) => <GoToDialog close={close} />, editor);
          break;
        case 'shortcuts':
          openKeyboardShortcuts(editor);
          break;
        default:
          return;
      }
      event.preventDefault();
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [file, editor, docState, finding]);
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

// Shared by every editor on the page: kept by paragraph, which is content.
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
  const docState = useDocState();
  const onFit = useCallback(() => docState.view().fit?.('width'), [docState]);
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
      onZoom={docState.setZoom}
    />
  );
});
