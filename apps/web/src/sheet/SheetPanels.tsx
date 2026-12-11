// Shows the open panel: Find and Replace, the print view, or an editor tool.

import { lazy, Suspense, useEffect } from 'react';

import { useEditor } from './editor.tsx';
import { useFindNavigation } from './find/navigation.ts';
import { closePanel, openPanel, panelOfKeys, usePanel } from './panels.ts';
import { FunctionPicker } from './ribbon/FormulasRibbon.tsx';

const LazyFindReplaceDialog = lazy(() =>
  import('./find/FindReplaceDialog.tsx').then((m) => ({ default: m.FindReplaceDialog })),
);
const LazyPrintView = lazy(() =>
  import('./print/PrintView.tsx').then((m) => ({ default: m.PrintView })),
);
const LazyChartEditor = lazy(() =>
  import('./chart/ChartEditor.tsx').then((m) => ({ default: m.ChartEditor })),
);

export function SheetPanels() {
  const { panel, opened } = usePanel();
  const editor = useEditor();
  const { cellInput } = editor;
  useFindNavigation(editor);

  useEffect(() => {
    // The cells' shortcuts open them from the cells; these keys do anywhere else in the editor
    // (the find box, the file name), where the browser would find or print the page itself.
    const onKey = (e: KeyboardEvent) => {
      // In the cells, their shortcuts decide (Ctrl+F does nothing while a cell is edited).
      if (e.defaultPrevented || e.target === cellInput.current) return;
      const found = panelOfKeys(e);
      if (found === undefined) return;
      e.preventDefault();
      openPanel(found);
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      closePanel();
    };
  }, [cellInput]);

  if (panel === 'find' || panel === 'replace' || panel === 'find-all')
    return (
      <Suspense fallback={null}>
        <LazyFindReplaceDialog panel={panel} opened={opened} />
      </Suspense>
    );
  if (panel === 'print')
    return (
      <Suspense fallback={null}>
        <LazyPrintView />
      </Suspense>
    );
  if (panel === 'chart')
    return (
      <Suspense fallback={null}>
        <LazyChartEditor />
      </Suspense>
    );
  if (panel === 'function') return <FunctionPicker close={closePanel} />;
  return null;
}
