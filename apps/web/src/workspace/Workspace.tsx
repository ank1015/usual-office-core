import { useEffect, useRef, useState } from 'react';
import { Workbook } from '@usual-office/core';
import {
  listFiles,
  lastOpened,
  openFile,
  createSpreadsheet,
  updateFile,
  deleteFile,
  type FileRecord,
} from '../storage.ts';
import { opening } from '../file/opening.ts';
import { DOCX_TYPE, docxWorkbook, withoutDocx } from '../file/docx.ts';
import { saveBlob, fileName } from '../sheet/ribbon/download.ts';
import { navigate } from '../route.ts';
import { Artwork } from './Artwork.tsx';
import { FileList, type WorkbookRow } from './FileList.tsx';
import './workspace.css';
function DeleteDialog({
  file,
  onDelete,
  onClose,
}: {
  file: WorkbookRow;
  onDelete: () => Promise<void>;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string>();
  useEffect(() => {
    dialog.current?.showModal();
    cancel.current?.focus();
  }, []);

  async function confirm() {
    setDeleting(true);
    setError(undefined);
    try {
      await onDelete();
      dialog.current?.close();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
      setDeleting(false);
    }
  }

  return (
    <dialog
      ref={dialog}
      className="delete-dialog"
      aria-labelledby="delete-file-title"
      onClose={onClose}
      onCancel={(e) => {
        if (deleting) e.preventDefault();
      }}
    >
      <h2 id="delete-file-title">Delete {file.name}?</h2>
      <p>This document will be deleted from this browser.</p>
      {error !== undefined && <p role="alert">{error}</p>}
      <div className="dialog-buttons">
        <button
          ref={cancel}
          type="button"
          disabled={deleting}
          onClick={() => dialog.current?.close()}
        >
          Cancel
        </button>
        <button
          type="button"
          className="confirm-delete"
          disabled={deleting}
          onClick={() => void confirm()}
        >
          Delete
        </button>
      </div>
    </dialog>
  );
}

async function create(source?: File) {
  let content: string;
  let name = 'Untitled document';
  let note;
  if (source) {
    const read = docxWorkbook(new Uint8Array(await source.arrayBuffer()), source.name);
    if (!read) throw new Error('This file could not be opened as a Word document.');
    content = read.content;
    name = withoutDocx(source.name);
    note = read.note;
  } else {
    using book = Workbook.create();
    const first = book.sheets()[0];
    if (!first) throw new Error('Missing initial sheet');
    book.apply({ type: 'addTab', kind: 'doc', name: 'Document', id: 'document' });
    book.apply({ type: 'removeSheet', sheet: first.id });
    content = book.toJson();
  }
  const file = await createSpreadsheet(content, name);
  if (note) sessionStorage.setItem('import-note:' + file.id, note);
  navigate({ page: 'doc', id: file.id });
}

async function download(row: WorkbookRow) {
  const found = await openFile(row.id);
  if (found?.file.kind !== 'sheet') throw new Error('Document not found');
  using book = opening(found.file.content, found.changes);
  saveBlob(
    new Blob([book.docx(book.sheets()[0]?.id ?? '')], { type: DOCX_TYPE }),
    fileName(row.name, 'docx'),
  );
}

export function Workspace({ blocked }: { blocked: boolean }) {
  const [files, setFiles] = useState<FileRecord[]>();
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  const [toDelete, setToDelete] = useState<WorkbookRow>();
  const input = useRef<HTMLInputElement>(null);
  const report = (cause: unknown) =>
    setError(cause instanceof Error ? cause.message : String(cause));
  useEffect(() => {
    void listFiles().then(setFiles, (cause: unknown) => setError(String(cause)));
  }, []);
  async function rename(file: WorkbookRow, name: string) {
    await updateFile(file.id, { name });
    setFiles(await listFiles());
  }
  async function remove(file: WorkbookRow) {
    await deleteFile(file.id);
    setFiles(await listFiles());
  }
  const rows = (files ?? [])
    .map((file) => ({
      id: file.id,
      name: file.name,
      opened: lastOpened(file),
      sequence: file.openSequence ?? 0,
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
            if (file) void create(file).catch(report);
          }}
        />
        <div className="title-row">
          <h1>Documents</h1>
          <div className="actions">
            <button
              type="button"
              className="btn primary"
              disabled={blocked}
              onClick={() => void create().catch(report)}
            >
              <Artwork name="plus" />
              New document
            </button>
            <button
              type="button"
              className="btn"
              disabled={blocked}
              onClick={() => input.current?.click()}
            >
              <Artwork name="import" />
              Import
            </button>
          </div>
        </div>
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
