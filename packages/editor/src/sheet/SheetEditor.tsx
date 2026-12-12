import type { CellRef } from '@usual-office/core/sheets';
import { useViewOptions } from './viewOptions.ts';
import { VersionContext } from './versions/context.ts';
import type { Version as SheetVersion } from '../workbook/versions.ts';
import { lazy, memo, Suspense, useState, useEffect, useMemo, useRef } from 'react';
import { useRoute } from '../host.tsx';
import { goToRange } from './ribbon/home/menus.tsx';
import { Grid } from './Grid.tsx';
import { GridMenu } from './menu/GridMenu.tsx';
import { SheetPanels } from './SheetPanels.tsx';
import { CommentCard } from './comments/CommentCard.tsx';
import { NoteBoxes } from './notes/NoteBoxes.tsx';
import { LinkLayer } from './links/LinkLayer.tsx';
import { TablePopups } from './table/TablePopups.tsx';
import { WorkbookRibbon } from './ribbon/WorkbookRibbon.tsx';
import { closeChanges, useChangesRequest } from './history/request.ts';
import { useEditorSelector, useEditorStore } from './editor.tsx';
import { useSheetSelection } from './presence.tsx';

const LazyVersionBar = lazy(() =>
  import('./versions/VersionHistory.tsx').then((m) => ({ default: m.VersionBar })),
);
const LazyVersionGrid = lazy(() =>
  import('./versions/VersionHistory.tsx').then((m) => ({ default: m.VersionGrid })),
);
const LazyChangesPane = lazy(() =>
  import('./history/ChangesPane.tsx').then((m) => ({ default: m.ChangesPane })),
);
import { parseSelection } from './gridSelection.ts';
import { useFileInfo } from '../editor/fileInfo.ts';
import { FullScreenExit } from './FullScreen.tsx';
import '../ui/chrome.css';
import '../ui/ribbon-shared.css';
import './sheet.css';
import './ribbon/ribbon.css';
import './excel.css';
import { closeDialog, closePane, DialogHost, openPane, usePaneId } from './ribbon/hosts.tsx';
import { Toasts } from './toast.tsx';
import { useSheetScope } from './scope.ts';

/** The parts drawn the same however the file's details change (its saving, its name). */
const ribbon = <WorkbookRibbon />;
const layers = (
  <>
    <GridMenu />
    <SheetPanels />
  </>
);
const overlays = (
  <>
    <NoteBoxes />
    <LinkLayer />
    <TablePopups />
  </>
);
const hosts = (
  <>
    <DialogHost />
    <Toasts />
    <FullScreenExit />
  </>
);

export const SheetEditor = memo(function SheetEditor({ pending }: { pending: boolean }) {
  const store = useEditorStore();
  useSheetSelection(store);
  const { sheet, opening, error } = useEditorSelector(
    (e) => ({ sheet: e.sheet, opening: e.opening, error: e.error }),
    (a, b) => a.sheet === b.sheet && a.opening === b.opening && a.error === b.error,
  );
  const info = useFileInfo();
  const route = useRoute();
  const at = route.page === 'doc' && route.id === info?.id ? route.at : undefined;
  const visited = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (pending || !at || !store) {
      visited.current = undefined;
      return;
    }
    const editor = store.get();
    const key = `${editor.sheet}!${at}`;
    if (visited.current === key) return;
    const { rowCount, columnCount } = editor.view.layout;
    // `sheet:B4:D20`, or a link's anchor: a Sheet Table or a defined name (LINK-SHEET-005).
    const area = at.startsWith('sheet:') ? undefined : editor.workbook.linkAnchorArea(at);
    const range = area
      ? area.sheet === editor.sheet
        ? area.range
        : undefined
      : at.startsWith('sheet:')
        ? parseSelection(at.slice(6), rowCount, columnCount)
        : undefined;
    if (range) {
      visited.current = key;
      goToRange(editor, range);
    }
  }, [at, store, sheet, opening, pending]);
  const pane = usePaneId();
  const [viewing, view] = useState<SheetVersion>();
  if (viewing && pane !== 'version-history') view(undefined);
  const { gridlines } = useViewOptions();
  const scope = useSheetScope();
  const changes = useChangesRequest();
  const changeTarget = useRef<{ sheet: string; cell: CellRef }>(undefined);
  useEffect(() => {
    const target = changeTarget.current;
    const editor = store?.get();
    if (!pending && editor && target?.sheet === editor.sheet && editor.goToCell.current) {
      changeTarget.current = undefined;
      editor.goToCell.current(target.cell);
      editor.focusGrid();
    }
  }, [pending, store, sheet, opening]);
  useEffect(() => {
    if (changes)
      openPane(scope, {
        id: 'sheet-changes',
        title: 'Changes',
        render: () => (
          <Suspense fallback={null}>
            <LazyChangesPane
              key={changes.n}
              initial={changes.filter}
              setTarget={(target) => {
                changeTarget.current = target;
              }}
            />
          </Suspense>
        ),
      });
  }, [changes, scope]);
  useEffect(
    () => () => {
      closeChanges(scope);
      closeDialog(scope);
      closePane(scope);
    },
    [scope],
  );
  const gridKey = sheet + ':' + opening;
  const grid = useMemo(() => <Grid key={gridKey} />, [gridKey]);
  const comments = useMemo(() => <CommentCard pending={pending} />, [pending]);
  const versions = useMemo(() => ({ viewing, view }), [viewing]);
  return (
    <VersionContext value={versions}>
      <div
        className="sheet-surface editor"
        inert={pending}
        aria-hidden={pending || undefined}
        data-sheet={sheet}
        data-gridlines={gridlines ? undefined : 'hidden'}
      >
        <div className="x-ribbon-slot" inert={!!viewing}>
          {ribbon}
        </div>
        {viewing ? (
          <Suspense fallback={null}>
            <LazyVersionBar
              version={viewing}
              name={info?.bookName ?? 'Workbook'}
              back={() => view(undefined)}
              restore={() => {
                if (store?.get().apply({ type: 'replaceWorkbook', file: viewing.json }))
                  view(undefined);
              }}
            />
            <LazyVersionGrid key={viewing.id} version={viewing} sheet={sheet} />
          </Suspense>
        ) : (
          grid
        )}
        {!viewing && (
          <>
            {layers}
            {comments}
            {overlays}
          </>
        )}
        {hosts}
        {error && (
          <p className="sheet-error" role="alert">
            {error.message}
          </p>
        )}
      </div>
    </VersionContext>
  );
});
