import { useListedStyles } from './styleSelection.ts';
import './doc.css';

import type { ParagraphList } from '@usual-office/core';
import { memo, useCallback, useEffect, useMemo } from 'react';

import { TaskPaneHost } from '../editor/ribbon/hosts.tsx';
import { useEditor } from '../editor/editor.tsx';
import { copied, fragmentText } from './clipboard.ts';
import { useFileInfo } from '../editor/fileInfo.ts';
import { matchShortcut } from '../editor/shortcuts.ts';
import { navigate } from '../route.ts';
import { openDialog } from '../editor/ribbon/hosts.tsx';
import { stepZoom } from './zoom.ts';
import { GoToDialog } from './ShortcutDialogs.tsx';
import { openKeyboardShortcuts } from './help/KeyboardShortcuts.tsx';
import { cycleFocus, RibbonKeyTips } from './ShortcutFocus.tsx';
import { openWordCount } from './DocReviewView.tsx';
import { DocEditor } from './DocEditor.tsx';
import { DocRibbon } from './DocRibbon.tsx';
import { docView, openPrintPreview, setDocView, setZoom, useDocView, zoomOf } from './docState.ts';
import { DocStatus } from './DocStatus.tsx';
import { FindPane } from './FindPane.tsx';
import { setFocusView, useFocusView } from './focusView.ts';
import { Icon } from '../editor/ribbon/Icon.tsx';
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
      const view = docView(),
        id = view.documentId;
      if (!id) return;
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
          setZoom(id, stepZoom(zoomOf(view, id), entry.command === 'zoomIn' ? 1 : -1));
          break;
        case 'actualSize':
          setZoom(id, 100);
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
        case 'nextDocument':
        case 'previousDocument': {
          if (!file) return;
          const at = file.docs.findIndex((d) => d.id === file.id);
          const next = file.docs[at + (entry.command === 'nextDocument' ? 1 : -1)];
          if (next) navigate({ page: 'doc', book: file.book, id: next.id });
          break;
        }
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

export function DocTabBody() {
  const editor = useEditor();
  const { pane } = useFind();
  const focus = useFocusView();
  useDocKeys();
  // Leaving the document leaves Focus too.
  useEffect(() => () => setFocusView(false), []);
  return (
    <div className="doc-body">
      <RibbonKeyTips />
      {pane && !focus ? <FindPane /> : null}

      <DocEditor key={`${editor.documentId}`} />
      {focus ? (
        <button
          type="button"
          className="doc-focus-exit"
          aria-label="Exit Focus"
          data-tip="Exit Focus"
          onPointerDown={(e) => e.preventDefault()}
          onClick={() => {
            setFocusView(false);
            editor.focusEditor();
          }}
        >
          <Icon icon="dismiss" size={16} />
        </button>
      ) : (
        <TaskPaneHost />
      )}
    </div>
  );
}

export function DocTabStatus() {
  const { documentId } = useEditor();
  const view = useDocView();
  const onFit = useCallback(() => docView().fit?.('width'), []);
  const onZoom = useCallback((percent: number) => setZoom(documentId, percent), [documentId]);
  const { index, selection } = view;
  // The body as drawn: `parts.body()` reads the engine again between an edit and its drawing.
  const body = view.body ?? index;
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
      onFit={onFit}
      onZoom={onZoom}
    />
  );
}
