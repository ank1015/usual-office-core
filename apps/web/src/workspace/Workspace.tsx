import { useEffect, useRef, useState } from 'react';
import { Document as LocalDocument, loadCore } from '@usual-office/core';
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
} from '../storage.ts';
import { navigate } from '../route.ts';
import { Artwork } from './Artwork.tsx';
import { FileList, type DocumentRow } from './FileList.tsx';
import { DeleteDialog } from '../file/DeleteDialog.tsx';
import { importFromDevice } from '../file/readOfficeFile.ts';
import { downloadWorkbook } from '../file/workbookFile.ts';
import './workspace.css';
async function create(source?: File, progress?: (stage: string) => void) {
  await loadCore();
  let file: FileRecord;
  if (source) file = await importFromDevice(source, undefined, progress);
  else {
    using blank = LocalDocument.create();
    file = await createWorkbook(blank.toJson());
  }
  navigate({ page: 'doc', book: file.book, id: file.id });
}

export function Workspace({ blocked }: { blocked: boolean }) {
  const [files, setFiles] = useState<FileRecord[]>();
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  const [toDelete, setToDelete] = useState<DocumentRow>();
  const [stage, setStage] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const report = (cause: unknown) =>
    setError(cause instanceof Error ? cause.message : String(cause));
  useEffect(() => {
    const refresh = () =>
      void listFiles().then(setFiles, (cause: unknown) => setError(String(cause)));
    refresh();
    return watchSaves((n) => {
      if (n.book) refresh();
    });
  }, []);
  const rows = recentWorkbooks(files ?? []).map((file) => ({
    id: file.book,
    name: file.bookName,
    docs: workbookDocuments(files ?? [], file.book),
    opened: lastOpened(file),
  }));
  const listed = rows.filter((f) => f.name.toLocaleLowerCase().includes(query.toLocaleLowerCase()));
  return (
    <div className="home">
      <header className="home-header">
        <div className="brand">
          <img src="/icon.svg" width="25" height="25" alt="" />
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
              void create(file, setStage)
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
              disabled={blocked || Boolean(stage)}
              onClick={() => void create().catch(report)}
            >
              <Artwork name="plus" />
              New workbook
            </button>
            <button
              type="button"
              className="btn"
              disabled={blocked || Boolean(stage)}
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
        {files &&
          (listed.length ? (
            <FileList
              files={listed}
              actions={{
                rename: (file, name) => void renameWorkbook(file.id, name).catch(report),
                download: (file) => void downloadWorkbook(file.id).catch(report),
                remove: setToDelete,
              }}
            />
          ) : (
            <div className="empty">
              <Artwork name="empty-book" />
              <p>{rows.length === 0 && !query ? 'No workbooks yet' : 'No workbooks match'}</p>
            </div>
          ))}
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
