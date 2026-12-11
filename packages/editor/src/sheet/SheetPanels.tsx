// Shows the open panel: Find and Replace, the print view, or an editor tool.

import { lazy, Suspense, useEffect } from 'react';

import { useEditorSelector, useEditorStore } from './editor.tsx';
import { useFindNavigation } from './find/navigation.ts';
import { closePanel, findIsBuiltIn, openPanel, panelOfKeys, usePanel } from './panels.ts';
import { useBuiltIn } from '../extensions/registry.ts';
import { inEditor, useSheetScope } from './scope.ts';
import { FunctionPicker } from './ribbon/FormulasRibbon.tsx';
import { eventTarget } from '../shadow.ts';

const LazyFindReplaceDialog = lazy(() =>
  import('./find/FindReplaceDialog.tsx').then((m) => ({ default: m.FindReplaceDialog })),
);
const LazyPrintView = lazy(() =>
  import('./print/PrintView.tsx').then((m) => ({ default: m.PrintView })),
);
const LazyChartEditor = lazy(() =>
  import('./chart/ChartEditor.tsx').then((m) => ({ default: m.ChartEditor })),
);

function FindNavigationWatcher() {
  const store = useEditorStore();
  // Only re-run when the open sheet or opening changes; normal edits/selections do not trigger this.
  const key = useEditorSelector((e) => `${e.sheet}:${e.opening}`);
  useFindNavigation(store, key);
  return null;
}

export function SheetPanels() {
  const { panel, opened } = usePanel();
  const store = useEditorStore();
  const scope = useSheetScope();
  const searching = useBuiltIn('usual-office.find');

  useEffect(() => {
    // The cells' shortcuts open them from the cells; these keys do anywhere else in the editor
    // (the find box, the file name), where the browser would find or print the page itself.
    const onKey = (e: KeyboardEvent) => {
      // In the cells, their shortcuts decide (Ctrl+F does nothing while a cell is edited).
      if (e.defaultPrevented || eventTarget(e) === store?.get().cellInput.current) return;
      // Another editor's keys are its own.
      if (!inEditor(scope, e)) return;
      const found = panelOfKeys(e);
      if (found === undefined || (found !== 'print' && !findIsBuiltIn(scope))) return;
      e.preventDefault();
      openPanel(scope, found);
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      closePanel(scope);
    };
  }, [store, scope]);

  return (
    <>
      <FindNavigationWatcher />
      {(panel === 'find' || panel === 'replace' || panel === 'find-all') && searching ? (
        <Suspense fallback={null}>
          <LazyFindReplaceDialog panel={panel} opened={opened} />
        </Suspense>
      ) : panel === 'print' ? (
        <Suspense fallback={null}>
          <LazyPrintView />
        </Suspense>
      ) : panel === 'chart' ? (
        <Suspense fallback={null}>
          <LazyChartEditor />
        </Suspense>
      ) : panel === 'function' ? (
        <FunctionPicker close={() => closePanel(scope)} />
      ) : null}
    </>
  );
}
