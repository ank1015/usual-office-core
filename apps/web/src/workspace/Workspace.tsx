import { useCallback, useEffect, useRef, useState } from 'react';

import { AccountButton } from '../account/AccountButton.tsx';
import { useAccount } from '../account/account.ts';
import { downloadFile, downloadWorkbook } from '../file/transfer.ts';
import { askedToBackUp, BackupDialog } from '../share/BackupDialog.tsx';
import {
  copyFile,
  createSpreadsheet,
  deleteFile,
  type FileRecord,
  isUpgradeBlocked,
  lastOpened,
  listFiles,
  type SheetFile,
  updateFile,
} from '../storage.ts';
import {
  deleteServerFile,
  fetchWorkbook,
  renameServerFile,
  listServerFiles,
  type ServerFile,
} from '../sync/serverFiles.ts';
import { Artwork } from './Artwork.tsx';
import { FileList, type WorkbookRow } from './FileList.tsx';
import { NewWorkbookDialog, ImportDialog } from './WorkbookDialogs.tsx';
import { MenuButton } from './MenuButton.tsx';
import { useFileDrop } from './useFileDrop.ts';
import './workspace.css';

const filters = ['All', 'Owned', 'Shared'] as const;

function roleOf(row: WorkbookRow) {
  return row.remote?.role ?? (row.local?.kind === 'sheet' ? row.local.server?.role : undefined);
}

/** What deleting a file does: an account's file goes from the server too (WORKSPACE-HOME-011). */
function deleteNote(file: WorkbookRow): string {
  const role = roleOf(file);
  if (role === 'owner') {
    return 'This file cannot be brought back. It is deleted from your account, and for everyone it is shared with.';
  }
  if (role !== undefined) {
    return 'This deletes the copy on this device. The file is still shared with you, on your account.';
  }
  return 'This file cannot be brought back.';
}

/** Why the server did not delete a file of the account's, said in the dialog. */
function notDeleted(error: string): Error {
  if (error === 'offline') {
    return new Error(
      "You're offline. Connect to the internet to delete this file from your account.",
    );
  }
  if (error === 'signed_out') return new Error('Sign in to delete this file from your account.');
  return new Error(`This file could not be deleted from your account (${error}). Try again.`);
}

async function download(file: WorkbookRow) {
  if (file.remote) downloadWorkbook(file.name, (await fetchWorkbook(file.id)).content);
  else await downloadFile(file.id);
}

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
      <p>{deleteNote(file)}</p>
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

/** Every file of the workspace, and making new ones. */
export function Workspace({ blocked }: { blocked: boolean }) {
  const [files, setFiles] = useState<FileRecord[]>();
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<(typeof filters)[number]>('All');
  const [sort, setSort] = useState<'last opened' | 'name'>('last opened');
  const [dialog, setDialog] = useState<'new' | 'import'>();
  const [chosen, setChosen] = useState<File>();
  const [toDelete, setToDelete] = useState<WorkbookRow>();
  const [error, setError] = useState<string>();

  const account = useAccount();
  // Listed for an account: another's, or none signed in, shows none.
  const [listedOnServer, setServerFiles] = useState<{ account: string; files: ServerFile[] }>();
  // The account asked once on this device; dismissed, not again this page either.
  const [backupDone, setBackupDone] = useState<string>();

  const add = useCallback((added: FileRecord[]) => {
    const ids = new Set(added.map(({ id }) => id));
    setFiles((current) => [...added, ...(current ?? []).filter(({ id }) => !ids.has(id))]);
  }, []);

  const report = useCallback((cause: unknown) => {
    setError(cause instanceof Error ? cause.message : String(cause));
  }, []);

  useEffect(() => {
    let live = true;
    void listFiles().then(
      (listed) => {
        if (live) add(listed);
      },
      (cause: unknown) => {
        if (live) report(cause);
      },
    );
    return () => {
      live = false;
    };
  }, [add, report]);

  // Signed in, the account's files on the server are listed too, as they are now.
  useEffect(() => {
    if (account === undefined) return;
    let live = true;
    void listServerFiles().then((answer) => {
      if (live && answer.ok) setServerFiles({ account: account.id, files: answer.value });
    });
    return () => {
      live = false;
    };
  }, [account]);

  const toBackUp =
    account === undefined || backupDone === account.id || askedToBackUp(account.id)
      ? []
      : (files ?? []).filter((file): file is SheetFile => file.kind === 'sheet' && !file.server);
  const here = new Set(files?.map((file) => (file.kind === 'sheet' ? file.server?.id : undefined)));
  const serverFiles =
    account !== undefined && listedOnServer?.account === account.id ? listedOnServer.files : [];
  const elsewhere = serverFiles.filter(({ id }) => !here.has(id));

  const drop = useCallback((file: File) => {
    if (isUpgradeBlocked()) return;
    setChosen(file);
    setDialog('import');
  }, []);
  const dragging = useFileDrop(drop);
  const rows: WorkbookRow[] = (files ?? []).map((local) => {
    const server = local.kind === 'sheet' ? local.server : undefined;
    return {
      local,
      id: local.id,
      name: local.name,
      opened: lastOpened(local),
      sequence: local.openSequence ?? 0,
      shared: server !== undefined && server.role !== 'owner',
      owner: serverFiles.find((f) => f.id === server?.id)?.owner,
    };
  });
  for (const remote of elsewhere)
    rows.push({
      remote,
      id: remote.id,
      name: remote.name,
      opened: remote.updatedAt,
      sequence: 0,
      shared: remote.role !== 'owner',
      owner: remote.owner,
    });

  async function rename(file: WorkbookRow, name: string) {
    if (file.remote) {
      const answer = await renameServerFile(file.remote.id, name);
      if (!answer.ok) throw new Error(`Could not rename ${file.name} (${answer.error}).`);
      setServerFiles(
        (now) =>
          now && {
            ...now,
            files: now.files.map((f) => (f.id === file.id ? answer.value.file : f)),
          },
      );
    } else add([await updateFile(file.id, { name })]);
  }
  async function copy(file: WorkbookRow) {
    const duplicate = file.remote
      ? await createSpreadsheet((await fetchWorkbook(file.id)).content, `Copy of ${file.name}`)
      : await copyFile(file.id);
    add([duplicate]);
  }
  async function remove(file: WorkbookRow) {
    if (roleOf(file) === 'owner') {
      const server = file.remote ?? (file.local?.kind === 'sheet' ? file.local.server : undefined);
      if (server) {
        const answer = await deleteServerFile(server.id);
        if (!answer.ok && answer.status !== 404) throw notDeleted(answer.error);
        setServerFiles(
          (now) => now && { ...now, files: now.files.filter((f) => f.id !== server.id) },
        );
      }
    }
    if (file.local) {
      await deleteFile(file.id);
      setFiles((now) => now?.filter((f) => f.id !== file.id));
    }
  }
  const lower = query.toLocaleLowerCase(navigator.language);
  const collator = new Intl.Collator(navigator.languages, { sensitivity: 'accent' });
  const listed = rows
    .filter(
      (f) =>
        (filter === 'All' || f.shared === (filter === 'Shared')) &&
        f.name.toLocaleLowerCase(navigator.language).includes(lower),
    )
    .toSorted((a, b) =>
      sort === 'name'
        ? collator.compare(a.name, b.name)
        : b.opened - a.opened || b.sequence - a.sequence,
    );
  const editable = (files ?? [])
    .filter((f): f is SheetFile => f.kind === 'sheet' && f.server?.role !== 'view')
    .toSorted(
      (a, b) => lastOpened(b) - lastOpened(a) || (b.openSequence ?? 0) - (a.openSequence ?? 0),
    );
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
        <AccountButton />
      </header>
      <main className="workspace">
        <div className="title-row">
          <h1>Workbooks</h1>
          <div className="actions">
            <button
              type="button"
              className="btn primary"
              disabled={blocked}
              onClick={() => setDialog('new')}
            >
              <Artwork name="plus" />
              New workbook
            </button>
            <button
              type="button"
              className="btn"
              disabled={blocked}
              onClick={() => {
                setChosen(undefined);
                setDialog('import');
              }}
            >
              <Artwork name="import" />
              Import
            </button>
          </div>
        </div>
        <div className="filter-row">
          <div className="filters" role="group" aria-label="Filter workbooks">
            {filters.map((f) => (
              <button
                type="button"
                key={f}
                aria-pressed={filter === f}
                onClick={() => setFilter(f)}
              >
                {f}
              </button>
            ))}
          </div>
          <MenuButton
            label={`Sort: ${sort}`}
            menuLabel="Sort"
            className="sort"
            items={[
              { label: 'Last opened', action: () => setSort('last opened') },
              { label: 'Name', action: () => setSort('name') },
            ]}
          >
            {sort === 'name' ? 'Name' : 'Last opened'}
            <Artwork name="caret" />
          </MenuButton>
        </div>
        {error && <p role="alert">{error}</p>}
        {files &&
          (listed.length ? (
            <FileList
              files={listed}
              actions={{
                rename: (file, name) => void rename(file, name).catch(report),
                copy: (file) => void copy(file).catch(report),
                download: (file) => void download(file).catch(report),
                remove: setToDelete,
              }}
            />
          ) : (
            <div className="empty">
              <Artwork name="empty-book" />
              <p>
                {rows.length === 0 && !query && filter === 'All'
                  ? 'No workbooks yet'
                  : 'No workbooks match'}
              </p>
            </div>
          ))}
      </main>
      {dialog === 'new' && <NewWorkbookDialog close={() => setDialog(undefined)} />}
      {dialog === 'import' && (
        <ImportDialog
          file={chosen}
          choose={setChosen}
          files={editable}
          close={() => setDialog(undefined)}
        />
      )}
      {account !== undefined && toBackUp.length > 0 && (
        <BackupDialog
          accountId={account.id}
          files={toBackUp}
          backedUp={(file) => {
            setFiles((now) => now?.map((entry) => (entry.id === file.id ? file : entry)));
            void listServerFiles().then((answer) => {
              if (answer.ok) setServerFiles({ account: account.id, files: answer.value });
            });
          }}
          close={() => setBackupDone(account.id)}
        />
      )}
      {toDelete !== undefined && (
        <DeleteDialog
          file={toDelete}
          onDelete={() => remove(toDelete)}
          onClose={() => setToDelete(undefined)}
        />
      )}
      {dragging && (
        <div
          className="drop-overlay"
          popover="manual"
          aria-hidden="true"
          ref={(node) => node?.showPopover()}
        >
          Drop to import
        </div>
      )}
    </div>
  );
}
