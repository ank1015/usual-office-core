import { useEffect, useRef, useState } from 'react';
import type { Backend, TabSummary, WorkbookSummary } from '@usual-office/core/backend';
import type { Author } from '@usual-office/core/book';
import { openWorkbook, type Session } from '@usual-office/session';
import type { Opened } from '../file/destination.ts';
import { recentWorkbooks, type TabFile } from '../workbook/files.ts';
import { DeleteDialog } from '../file/DeleteDialog.tsx';
import { HomeListSkeleton } from '../ui/Skeleton.tsx';
import { Artwork } from './Artwork.tsx';
import { FileList, type DocumentRow } from './FileList.tsx';
import './workspace.css';
import { iconUrl } from '../ui/assets.ts';
import type { Preferences } from '../preferences.ts';

// Shared by the page: which engines were fetched ahead, the same for every editor.
let bookPrefetched = false;
function prefetchBook() {
  if (bookPrefetched) return;
  bookPrefetched = true;
  void import('@usual-office/core').then((m) => m.load({ engines: ['book'] }));
}

// Shared by the page, as `bookPrefetched` is.
const prefetchedEngines = new Set<string>();
function prefetchEngine(kind: 'doc' | 'sheet' | 'canvas' | 'slides') {
  prefetchBook();
  if (prefetchedEngines.has(kind)) return;
  prefetchedEngines.add(kind);
  switch (kind) {
    case 'doc':
      void import('@usual-office/core').then((m) => m.load({ engines: ['docs'] }));
      break;
    case 'sheet':
      void import('@usual-office/core').then((m) => m.load({ engines: ['sheets'] }));
      break;
    case 'canvas':
      void import('@usual-office/core').then((m) => m.load({ engines: ['canvas'] }));
      break;
    case 'slides':
      void import('@usual-office/core').then((m) => m.load({ engines: ['slides'] }));
      break;
  }
}

function prefetchWorkbook(file: DocumentRow) {
  const first = file.docs[0];
  if (!first) {
    prefetchBook();
    return;
  }
  if (first.sheet) prefetchEngine('sheet');
  else if (first.kind === 'canvas' || first.kind === 'html') prefetchEngine('canvas');
  else if (first.kind === 'slides') prefetchEngine('slides');
  else prefetchEngine('doc');
}

async function create(
  backend: Backend,
  preferences: Preferences | undefined,
  open: (book: string, tab?: string) => void,
  source?: File,
  progress?: (stage: string) => void,
) {
  let file: Opened;
  if (source) {
    await import('@usual-office/core').then((m) => m.load({ engines: ['book'] }));
    const { importFromDevice } = await import('../file/readOfficeFile.ts');
    file = await importFromDevice(source, { backend, preferences }, progress);
  } else {
    const [{ Document: LocalDocument, load }, { createWorkbook }] = await Promise.all([
      import('@usual-office/core'),
      import('../workbook/create.ts'),
    ]);
    await load({ engines: ['book', 'docs'] });
    using blank = LocalDocument.create();
    file = await createWorkbook(backend, blank.toJson());
  }
  open(file.book, file.id);
}

/** Runs `use` with the workbook open (to rename or download it), and closes it after. */
async function withOpened<T>(
  backend: Backend,
  author: Author,
  id: string,
  use: (session: Session) => T | Promise<T>,
): Promise<T> {
  const session = await openWorkbook({ backend, id, author, lazy: true });
  try {
    return await use(session);
  } finally {
    await session.close();
  }
}

/** A listed tab as Home's list shows it. */
const rowTab = (t: TabSummary): DocumentRow['docs'][number] => ({
  id: t.id,
  name: t.name,
  ...(t.kind === 'sheet' && t.part && { sheet: t.part }),
  ...(t.kind !== 'document' && { kind: t.kind as NonNullable<TabFile['kind']> }),
});

/**
 * A home page of the backend's workbooks: search, new, import, and the list. `open` opens a
 * workbook (at a tab); `href` is the address a workbook's link goes to. A rename or download
 * opens the workbook as `author`. `preferences` are those the host gives its editors, where an
 * import keeps its note for the editor that opens it.
 */
export function Workspace({
  backend,
  author,
  preferences,
  blocked = false,
  open,
  href,
}: {
  backend: Backend;
  author: Author;
  preferences?: Preferences;
  blocked?: boolean;
  open: (book: string, tab?: string) => void;
  href: (book: string) => string;
}) {
  const [files, setFiles] = useState<WorkbookSummary[]>();
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  const [toDelete, setToDelete] = useState<DocumentRow>();
  const [stage, setStage] = useState('');
  const [creating, setCreating] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const report = (cause: unknown) =>
    setError(cause instanceof Error ? cause.message : String(cause));
  useEffect(() => {
    const refresh = () =>
      void backend.list().then(setFiles, (cause: unknown) => setError(String(cause)));
    refresh();
    // A workbook made, renamed or removed, here or elsewhere, for a backend that tells.
    return backend.watch?.(refresh);
  }, [backend]);
  const rows = recentWorkbooks(files ?? []).map((file): DocumentRow => ({
    id: file.id,
    name: file.name,
    docs: (file.tabs ?? []).filter((t) => !t.hidden).map(rowTab),
    opened: file.openedAt ?? file.updatedAt,
  }));
  const listed = rows.filter((f) => f.name.toLocaleLowerCase().includes(query.toLocaleLowerCase()));
  const busy = blocked || creating || Boolean(stage);
  return (
    <div className="uo-workspace home">
      <header className="home-header">
        <div className="brand">
          <img src={iconUrl} width="25" height="25" alt="" />
          Usual Office
        </div>
        <label className="search">
          <Artwork name="search" />
          <input
            type="search"
            aria-label="Search workbooks"
            placeholder="Search"
            value={query}
            onChange={(e) => setQuery(e.currentTarget.value)}
          />
        </label>
      </header>
      <main className="workspace">
        <input
          ref={input}
          hidden
          type="file"
          accept=".docx,.xlsx,.pptx,.pptm,.potx,.potm,.ppsx,.ppsm,.uoffice"
          aria-label="Import Word document or Excel workbook"
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = '';
            if (file) {
              setError('');
              setStage('Reading file…');
              void create(backend, preferences, open, file, setStage)
                .catch(report)
                .finally(() => setStage(''));
            }
          }}
        />
        <div className="title-row">
          <h1>Workbooks</h1>
          <div className="actions">
            <button
              type="button"
              className="btn primary"
              disabled={busy}
              aria-busy={creating || undefined}
              onPointerEnter={() => prefetchEngine('doc')}
              onFocus={() => prefetchEngine('doc')}
              onClick={() => {
                if (creating) return;
                setError('');
                setCreating(true);
                void create(backend, preferences, open)
                  .catch(report)
                  .finally(() => setCreating(false));
              }}
            >
              <Artwork name="plus" />
              New workbook
            </button>
            <button
              type="button"
              className="btn"
              disabled={busy}
              onPointerEnter={prefetchBook}
              onFocus={prefetchBook}
              onClick={() => input.current?.click()}
            >
              <Artwork name="import" />
              Import
            </button>
          </div>
        </div>
        {stage && (
          <div role="status">
            <progress aria-label="Import progress" /> {stage}
          </div>
        )}
        {error && <p role="alert">{error}</p>}
        {files === undefined ? (
          <HomeListSkeleton />
        ) : listed.length ? (
          <FileList
            files={listed}
            onPrefetch={prefetchWorkbook}
            actions={{
              open: (file) => open(file.id),
              href: (file) => href(file.id),
              rename: (file, name) =>
                void Promise.all([
                  import('../workbook/tabOps.ts'),
                  import('@usual-office/core').then((m) => m.load({ engines: ['book'] })),
                ])
                  .then(([{ renameWorkbook }]) =>
                    withOpened(backend, author, file.id, (session) => {
                      renameWorkbook(session, name);
                    }),
                  )
                  .then(() => backend.watch === undefined && void backend.list().then(setFiles))
                  .catch(report),
              download: (file) =>
                void import('../file/workbookFile.ts')
                  .then(({ downloadWorkbook }) =>
                    withOpened(backend, author, file.id, (session) => downloadWorkbook(session)),
                  )
                  .catch(report),
              remove: setToDelete,
            }}
          />
        ) : (
          <div className="empty">
            <Artwork name="empty-book" />
            <p>{rows.length === 0 && !query ? 'No workbooks yet' : 'No workbooks match'}</p>
          </div>
        )}
      </main>
      {toDelete !== undefined && (
        <DeleteDialog
          file={toDelete}
          count={toDelete.docs.filter((d) => !d.sheet).length}
          sheets={toDelete.docs.filter((d) => d.sheet).length}
          onDelete={() =>
            backend
              .delete(toDelete.id)
              .then(() => setFiles((all) => all?.filter((f) => f.id !== toDelete.id)))
          }
          onClose={() => setToDelete(undefined)}
        />
      )}
    </div>
  );
}
