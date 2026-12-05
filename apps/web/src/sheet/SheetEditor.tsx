import { parseSelection } from './gridSelection.ts';
import { overlaps } from './table/tableModel.ts';
import { VersionGrid, VersionBar, VersionContext } from './versions/VersionHistory.tsx';
import type { SheetVersion } from '../storage.ts';
import { usePaneId } from './ribbon/hosts.tsx';
import { useState, useEffect, useRef } from 'react';
import { useRoute } from '../route.ts';
import { goToRange } from './ribbon/home/menus.tsx';
import { Grid } from './Grid.tsx';
import { GridMenu } from './menu/GridMenu.tsx';
import { SheetPanels } from './SheetPanels.tsx';
import { CommentCard } from './comments/CommentCard.tsx';
import { NoteBoxes } from './notes/NoteBoxes.tsx';
import { LinkLayer } from './links/LinkLayer.tsx';
import { TablePopups } from './table/TablePopups.tsx';
import { WorkbookRibbon } from './ribbon/WorkbookRibbon.tsx';
import { closeDialog, closePane, DialogHost, openPane } from './ribbon/hosts.tsx';
import { closeChanges, useChangesRequest } from './history/request.ts';
import { useEditor } from './editor.tsx';
import { useViewOptions } from './viewOptions.ts';
import { useFileInfo } from '../editor/fileInfo.ts';
import { Toasts } from './toast.tsx';
import './sheet.css';
import './ribbon/ribbon.css';
import './excel.css';

function Changes() {
  const request = useChangesRequest();
  const info = useFileInfo();
  const filter = request?.filter;
  const selected =
    filter?.scope === 'range' ? parseSelection(filter.range, 1048576, 16384) : undefined;
  function matches(text: string | undefined) {
    const range = text && parseSelection(text, 1048576, 16384);
    return !!(range && selected && overlaps(range, selected));
  }
  const entries = info?.history.filter(
    (h) =>
      !filter ||
      filter.scope === 'workbook' ||
      (h.sheet === filter.sheet && (filter.scope === 'sheet' || matches(h.range))),
  );
  return (
    <ol>
      {entries?.map((h, i) => (
        <li key={i}>{h.action}</li>
      ))}
    </ol>
  );
}

export function SheetEditor({ pending }: { pending: boolean }) {
  const editor = useEditor();
  const info = useFileInfo();
  const route = useRoute();
  const at = route.page === 'doc' && route.id === info?.id ? route.at : undefined;
  const visited = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (pending || !at?.startsWith('sheet:')) {
      visited.current = undefined;
      return;
    }
    const key = `${editor.sheet}!${at}`;
    if (visited.current === key) return;
    const { rowCount, columnCount } = editor.view.layout;
    const range = parseSelection(at.slice(6), rowCount, columnCount);
    if (range) {
      visited.current = key;
      goToRange(editor, range);
    }
  }, [at, editor, pending]);
  const pane = usePaneId();
  const [viewing, view] = useState<SheetVersion>();
  if (viewing && pane !== 'version-history') view(undefined);
  const { gridlines } = useViewOptions();
  const changes = useChangesRequest();
  useEffect(() => {
    if (changes)
      openPane({ id: 'sheet-changes', title: 'Show Changes', render: () => <Changes /> });
  }, [changes]);
  useEffect(
    () => () => {
      closeChanges();
      closeDialog();
      closePane();
    },
    [],
  );
  return (
    <VersionContext value={{ viewing, view }}>
      <div
        className="sheet-surface editor"
        inert={pending}
        aria-hidden={pending || undefined}
        data-sheet={editor.sheet}
        data-gridlines={gridlines ? undefined : 'hidden'}
      >
        <div className="x-ribbon-slot" inert={!!viewing}>
          <WorkbookRibbon />
        </div>
        {viewing ? (
          <>
            <VersionBar
              version={viewing}
              name={info?.bookName ?? 'Workbook'}
              back={() => view(undefined)}
              restore={() => {
                if (editor.apply({ type: 'replaceWorkbook', file: viewing.content }))
                  view(undefined);
              }}
            />
            <VersionGrid key={viewing.id} version={viewing} sheet={editor.sheet} />
          </>
        ) : (
          <Grid key={editor.sheet + ':' + editor.opening} />
        )}
        {!viewing && (
          <>
            <GridMenu />
            <SheetPanels />
            <CommentCard />
            <NoteBoxes />
            <LinkLayer />
            <TablePopups />
          </>
        )}
        <DialogHost />
        <Toasts />
        {editor.error && (
          <p className="sheet-error" role="alert">
            {editor.error.message}
          </p>
        )}
      </div>
    </VersionContext>
  );
}
