// Shows the open panel: Find and Replace, the print view, or an editor tool.

import { useEffect } from 'react';

import { ChartEditor } from './chart/ChartEditor.tsx';
import { useEditor } from './editor.tsx';
import { FindReplaceDialog } from './find/FindReplaceDialog.tsx';
import { useFindNavigation } from './find/navigation.ts';
import { closePanel, openPanel, panelOfKeys, usePanel } from './panels.ts';
import { PrintView } from './print/PrintView.tsx';
import { FunctionPicker } from './ribbon/FormulasRibbon.tsx';
import './find/find.css';
import './print/print.css';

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
    return <FindReplaceDialog panel={panel} opened={opened} />;
  if (panel === 'print') return <PrintView />;
  if (panel === 'chart') return <ChartEditor />;
  if (panel === 'function') return <FunctionPicker close={closePanel} />;
  return null;
}
