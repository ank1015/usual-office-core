import { useEffect, useRef, useState } from 'react';
import {
  listFiles,
  lastOpened,
  createWorkbook,
  recentWorkbooks,
  workbookDocuments,
  watchSaves,
  renameWorkbook,
  deleteWorkbook,
  type FileRecord,
} from '@usual-office/session/indexeddb';
import { DeleteDialog } from '../file/DeleteDialog.tsx';
import { HomeListSkeleton } from '../ui/Skeleton.tsx';
import { Artwork } from './Artwork.tsx';
import { FileList, type DocumentRow } from './FileList.tsx';
import './workspace.css';
import { iconUrl } from '../ui/assets.ts';

// Shared by the page: which engines were fetched ahead, the same for every editor.
let bookPrefetched = false;
function prefetchBook() {
  if (bookPrefetched) return;
  bookPrefetched = true;
  void import('@usual-office/core').then((m) => m.load({ engines: ['book'] }));
}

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
  open: (book: string, tab?: string) => void,
  source?: File,
  progress?: (stage: string) => void,
) {
  let file: FileRecord;
  if (source) {
    await import('@usual-office/core').then((m) => m.load({ engines: ['book'] }));
    const { importFromDevice } = await import('../file/readOfficeFile.ts');
    file = await importFromDevice(source, undefined, progress);
  } else {
    const { Document: LocalDocument, load } = await import('@usual-office/core');
    await load({ engines: ['book', 'docs'] });
    using blank = LocalDocument.create();
    file = await createWorkbook(blank.toJson());
  }
  open(file.book, file.id);
}

/**
 * A home page of the device's workbooks: search, new, import, and the list. `open` opens a
 * workbook (at a tab); `href` is the address a workbook's link goes to.
 */
export function Workspace({
  blocked = false,
  open,
  href,
}: {
  blocked?: boolean;
  open: (book: string, tab?: string) => void;
  href: (book: string) => string;
}) {
  const [files, setFiles] = useState<FileRecord[]>();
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
      void listFiles().then(setFiles, (cause: unknown) => setError(String(cause)));
    refresh();
    return watchSaves((n) => {
      if (n.book && !n.content) refresh();
    });
  }, []);
  const rows = recentWorkbooks(files ?? []).map((file) => ({
    id: file.book,
    name: file.bookName,
    docs: workbookDocuments(files ?? [], file.book),
    opened: lastOpened(file),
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
              void create(open, file, setStage)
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
                void create(open)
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
              rename: (file, name) => void renameWorkbook(file.id, name).catch(report),
              download: (file) =>
                void import('../file/workbookFile.ts')
                  .then(({ downloadWorkbook }) => downloadWorkbook(file.id))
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
          onDelete={() => deleteWorkbook(toDelete.id)}
          onClose={() => setToDelete(undefined)}
        />
      )}
    </div>
  );
}
