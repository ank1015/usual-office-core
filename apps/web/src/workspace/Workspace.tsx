import { useEffect, useRef, useState } from 'react';
import { Document as LocalDocument } from '@usual-office/core';
import {
  listFiles,
  lastOpened,
  readFile,
  sheetsId,
  createWorkbook,
  recentWorkbooks,
  workbookDocuments,
  watchSaves,
  renameWorkbook,
  deleteWorkbook,
  type FileRecord,
} from '../storage.ts';
import { DOCX_TYPE, withoutDocx } from '../file/docx.ts';
import { saveBlob, fileName } from '../editor/ribbon/download.ts';
import { navigate } from '../route.ts';
import { Artwork } from './Artwork.tsx';
import { FileList, type DocumentRow } from './FileList.tsx';
import { DeleteDialog } from '../file/DeleteDialog.tsx';
import { writeWordFile } from '../file/writeWordFile.ts';
import { readWordFile } from '../file/readWordFile.ts';
import './workspace.css';
async function create(source?: File, progress?: (stage: string) => void) {
  let content: string;
  let name;
  let note;
  if (source) {
    const read = await readWordFile(source, progress);
    if (!read) throw new Error('This file could not be opened as a Word document.');
    content = read.content;
    name = withoutDocx(source.name);
    note = read.note;
  } else {
    using book = LocalDocument.create();
    content = book.toJson();
  }
  progress?.('Saving document…');
  const file = await createWorkbook(content, name, note);
  navigate({ page: 'doc', book: file.book, id: file.id });
}

async function download(row: Pick<FileRecord, 'id' | 'name'>) {
  const found = await readFile(row.id);
  if (!found) throw new Error('Document not found');
  if (found.sheet) {
    const grids = await readFile(sheetsId(found.book));
    if (!grids) throw new Error('Sheet data is unavailable.');
    saveBlob(
      new Blob([grids.content], { type: 'application/json' }),
      fileName(found.bookName, 'usheet'),
    );
    return;
  }
  const bytes = await writeWordFile({ content: found.content, pending: [] }, row.name);
  saveBlob(new Blob([bytes], { type: DOCX_TYPE }), fileName(row.name, 'docx'));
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
          accept=".docx"
          aria-label="Import Word document"
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = '';
            if (file) {
              setError('');
              setStage('Reading Word file…');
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
                download: (file) => void download(file).catch(report),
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
