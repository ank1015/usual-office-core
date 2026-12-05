import { useEffect, useRef, useState } from 'react';
import { Document as LocalDocument } from '@usual-office/core';
import {
  listFiles,
  lastOpened,
  readFile,
  createDocument,
  updateFile,
  deleteFile,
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
  let name = 'Untitled document';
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
  const file = await createDocument(content, name, note);
  navigate({ page: 'doc', id: file.id });
}

async function download(row: DocumentRow) {
  const found = await readFile(row.id);
  if (!found) throw new Error('Document not found');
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
    void listFiles().then(setFiles, (cause: unknown) => setError(String(cause)));
  }, []);
  async function rename(file: DocumentRow, name: string) {
    await updateFile(file.id, { name });
    setFiles(await listFiles());
  }
  async function remove(file: DocumentRow) {
    await deleteFile(file.id);
    setFiles(await listFiles());
  }
  const rows = (files ?? [])
    .map((file) => ({
      id: file.id,
      name: file.name,
      opened: lastOpened(file),
      sequence: 0,
    }))
    .toSorted((a, b) => b.opened - a.opened || b.sequence - a.sequence);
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
            aria-label="Search documents"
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
          <h1>Documents</h1>
          <div className="actions">
            <button
              type="button"
              className="btn primary"
              disabled={blocked || Boolean(stage)}
              onClick={() => void create().catch(report)}
            >
              <Artwork name="plus" />
              New document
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
                rename: (file, name) => void rename(file, name).catch(report),
                download: (file) => void download(file).catch(report),
                remove: setToDelete,
              }}
            />
          ) : (
            <div className="empty">
              <Artwork name="empty-book" />
              <p>{rows.length === 0 && !query ? 'No documents yet' : 'No documents match'}</p>
            </div>
          ))}
      </main>
      {toDelete !== undefined && (
        <DeleteDialog
          file={toDelete}
          onDelete={() => remove(toDelete)}
          onClose={() => setToDelete(undefined)}
        />
      )}
    </div>
  );
}
