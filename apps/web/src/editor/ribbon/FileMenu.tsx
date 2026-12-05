// The File menu, as Word's on the web: at its top, where the file is saved; then New ›, Open ›,
// Create a Copy ›, Export ›, Print | Rename, Delete, Info ›, Options ›. Files live in this
// browser, so Share and Move File, which need an account, are left out.

import { Document as LocalDocument } from '@usual-office/core';
import { useEffect, useState } from 'react';

import { openEditLinks } from '../../dataLinks/dialogs.tsx';
import { openAutoCorrectOptions } from '../../doc/AutoCorrectOptions.tsx';
import { docView, openPrintPreview } from '../../doc/docState.ts';
import { DeleteDialog } from '../../file/DeleteDialog.tsx';
import { DOCX_TYPE, withoutDocx } from '../../file/docx.ts';
import { documentMarkdown, documentText } from '../../file/exportText.ts';
import { readWordFile } from '../../file/readWordFile.ts';
import { writeWordFile } from '../../file/writeWordFile.ts';
import {
  downloadGoogleFontsWhenUsed,
  setDownloadGoogleFontsWhenUsed,
} from '../../fonts/googleFonts.ts';
import { navigate } from '../../route.ts';
import {
  addDocument,
  createWorkbook,
  copyWorkbook,
  recentWorkbooks,
  workbookDocuments,
  watchSaves,
  type FileRecord,
  lastOpened,
  listFiles,
} from '../../storage.ts';
import { currentAuthor, setAuthor } from '../comments/author.ts';
import { type Editor, useEditor } from '../editor.tsx';
import { type FileInfo, useFileInfo } from '../fileInfo.ts';
import { showToast } from '../toast.tsx';
import { RibbonDialog, RibbonField } from './controls.tsx';
import { fileName, saveBlob } from './download.ts';
import { openDialog } from './hosts.tsx';
import { Icon } from './Icon.tsx';
import type { MenuEntry } from './menu.tsx';

/** How many files Open lists, as Word's. */
const RECENT = 10;

function Options({ close }: { close: () => void }) {
  const [name, setName] = useState(currentAuthor);
  return (
    <RibbonDialog
      title="Options"
      close={close}
      action="OK"
      submit={() => {
        setAuthor(name);
        close();
      }}
    >
      <RibbonField label="Your name">
        <input value={name} onChange={(e) => setName(e.target.value)} />
      </RibbonField>
    </RibbonDialog>
  );
}

const report = (cause: unknown) =>
  showToast(cause instanceof Error ? cause.message : String(cause));
const workspace = () => navigate({ page: 'workspace' });

async function createAndOpen(content: string, name?: string, note?: string, book?: string) {
  const file = await (book
    ? addDocument(book, content, name, note)
    : createWorkbook(content, name, note));
  navigate({ page: 'doc', book: file.book, id: file.id });
}

/** Opens the device's file picker; the Word file chosen becomes a document here and opens. */
export function openFromDevice(book?: string) {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = `.docx,${DOCX_TYPE}`;
  input.hidden = true;
  input.addEventListener('cancel', () => input.remove());
  input.addEventListener('change', () => {
    const chosen = input.files?.[0];
    input.remove();
    if (chosen === undefined) return;
    void readWordFile(chosen)
      .then((read) => {
        if (!read) throw new Error('This file could not be opened as a Word document.');
        return createAndOpen(read.content, withoutDocx(chosen.name), read.note, book);
      })
      .catch(report);
  });
  // In the page while the picker is open, as browsers expect of a file input.
  document.body.append(input);
  input.click();
}

function downloadWord(editor: Editor, name: string) {
  void writeWordFile(editor.model.workerSnapshot(), name).then(
    (bytes) => saveBlob(new Blob([bytes], { type: DOCX_TYPE }), fileName(name, 'docx')),
    report,
  );
}

function downloadText(name: string, markdown: boolean) {
  const doc = docView().body?.doc;
  if (!doc) return;
  const text = markdown ? documentMarkdown(doc) : documentText(doc);
  const type = markdown ? 'text/markdown;charset=utf-8' : 'text/plain;charset=utf-8';
  saveBlob(new Blob([text], { type }), fileName(name, markdown ? 'md' : 'txt'));
}

function when(ms: number) {
  return new Date(ms).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}

/** When a file was last opened, as Open lists it: the time today, else the date. */
function openedNote(ms: number, now = Date.now()) {
  const date = new Date(ms);
  return date.toDateString() === new Date(now).toDateString()
    ? date.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
    : date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

/** A size as Word's Info shows it: bytes, KB or MB. */
function sizeText(bytes: number) {
  if (bytes < 1024) return `${bytes} bytes`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 102.4) / 10} KB`;
  return `${Math.round(bytes / 104_857.6) / 10} MB`;
}

function InfoCard({ file }: { file: FileInfo }) {
  const [docs, setDocs] = useState(file.docs);
  useEffect(() => {
    let live = true;
    const refresh = () =>
      void listFiles().then((files) => {
        if (live) setDocs(workbookDocuments(files, file.book));
      }, report);
    refresh();
    const stop = watchSaves((notice) => {
      if (notice.book === file.book || file.docs.some((d) => d.id === notice.file)) refresh();
    });
    return () => {
      live = false;
      stop();
    };
  }, [file.book, file.docs]);
  const rows: [string, string][] = [
    ['Name', file.bookName],
    ['Documents', String(docs.length)],
    ['Location', 'This device'],
    [
      'Size',
      sizeText(new Blob(docs.map((d) => (d.id === file.id ? file.current() : d.content))).size),
    ],
    ['Created', when(Math.min(...docs.map((d) => d.createdAt)))],
    ['Modified', when(Math.max(file.updatedAt, ...docs.map((d) => d.updatedAt)))],
  ];
  return (
    <dl className="x-file-info" aria-label="File info">
      {rows.map(([term, value]) => (
        <div key={term}>
          <dt>{term}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}

function savedLine(status: string | undefined) {
  if (status === 'Saving…') return 'Saving to this device…';
  if (status === 'Not saved') return 'Not saved to this device';
  return 'Saved to this device';
}

export function fileMenu(
  editor: Editor,
  file: FileInfo | undefined,
  recent: readonly FileRecord[],
): MenuEntry[] {
  const name = file?.name ?? 'Document';
  const others = recent.filter((entry) => entry.book !== file?.book).slice(0, RECENT);
  const failed = file?.status === 'Not saved';
  return [
    {
      type: 'custom',
      label: 'Saved',
      render: () => (
        <div className="x-file-saved" data-state={failed ? 'failed' : undefined}>
          <Icon icon={failed ? 'file:not-saved' : 'layout:device-saved'} />
          <span>{savedLine(file?.status)}</span>
        </div>
      ),
    },
    {
      label: 'New',
      icon: 'layout:new',
      submenu: () => [
        {
          label: 'Blank workbook',
          icon: 'layout:docx',
          run: () => {
            using blank = LocalDocument.create();
            void createAndOpen(blank.toJson()).catch(report);
          },
        },
      ],
    },
    {
      label: 'Open',
      icon: 'layout:open',
      submenu: () => [
        { type: 'heading', label: 'Recently Opened' },
        ...(others.length === 0
          ? [{ label: 'No other workbooks', disabled: true }]
          : others.map((entry): MenuEntry => ({
              label: entry.bookName,
              icon: 'layout:docx',
              note: openedNote(lastOpened(entry)),
              run: () => navigate({ page: 'doc', book: entry.book }),
            }))),
        { type: 'divider' },
        { label: 'View all files', icon: 'file:see-all', run: workspace },
        {
          label: 'Open files from this device',
          icon: 'layout:upload',
          run: () => openFromDevice(),
        },
      ],
    },
    { type: 'divider' },
    {
      label: 'Create a Copy',
      icon: 'layout:create-copy',
      submenu: () => [
        {
          label: 'Create a copy on this device',
          icon: 'layout:workspace-copy',
          disabled: file === undefined,
          run: () => {
            if (file)
              void file
                .flush()
                .then(() => copyWorkbook(file.book, file.id))
                .then((copy) => navigate({ page: 'doc', ...copy }))
                .catch(report);
          },
        },
        {
          label: 'Download a copy',
          icon: 'layout:download',
          run: () => downloadWord(editor, name),
        },
      ],
    },
    {
      label: 'Export',
      icon: 'layout:export',
      submenu: () => [
        {
          label: 'Download as Word Document (.docx)',
          icon: 'layout:docx',
          run: () => downloadWord(editor, name),
        },
        { label: 'Download as PDF (.pdf)', icon: 'layout:pdf', run: () => openPrintPreview('pdf') },
        {
          label: 'Download as Markdown (.md)',
          icon: 'layout:markdown',
          run: () => downloadText(name, true),
        },
        {
          label: 'Download as Plain Text (.txt)',
          icon: 'layout:text-file',
          run: () => downloadText(name, false),
        },
      ],
    },
    { label: 'Print', icon: 'layout:print-blue', run: () => openPrintPreview('print') },
    { type: 'divider' },
    { label: 'Rename', icon: 'layout:rename', run: () => file?.editName() },
    {
      label: 'Delete',
      icon: 'layout:delete-file',
      disabled: file === undefined,
      run: () =>
        file &&
        openDialog((close) => (
          <DeleteDialog
            file={{ name: file.bookName }}
            count={file.docs.length}
            onClose={close}
            onDelete={file.remove}
          />
        )),
    },
    {
      label: 'Info',
      icon: 'layout:info',
      submenu: () => [
        ...(file === undefined
          ? []
          : ([
              { type: 'custom', label: 'File info', render: () => <InfoCard file={file} /> },
              { type: 'divider' },
            ] as MenuEntry[])),
        { label: 'Edit Links to Files', icon: 'file:link', run: () => openEditLinks() },
        { label: 'Open file location', icon: 'file:folder', run: workspace },
      ],
    },
    {
      label: 'Options',
      icon: 'layout:options',
      submenu: () => [
        {
          label: 'Your name',
          icon: 'layout:person',
          run: () => openDialog((close) => <Options close={close} />),
        },
        {
          label: 'Download Google Fonts when used',
          checked: downloadGoogleFontsWhenUsed(),
          checkRole: 'menuitemcheckbox',
          icon: downloadGoogleFontsWhenUsed() ? 'checkmark' : undefined,
          run: () => setDownloadGoogleFontsWhenUsed(!downloadGoogleFontsWhenUsed()),
        },
        { label: 'AutoCorrect', icon: 'layout:autocorrect', run: openAutoCorrectOptions },
      ],
    },
  ];
}

/**
 * The File menu's entries, made when it opens. The files in this browser are read each time it
 * opens, for Open's recent files.
 */
export function useFileMenu(): () => MenuEntry[] {
  const editor = useEditor();
  const file = useFileInfo();
  const [recent, setRecent] = useState<FileRecord[]>([]);
  useEffect(() => {
    let live = true;
    const refresh = () =>
      void listFiles().then((files) => {
        if (live) setRecent(recentWorkbooks(files));
      }, report);
    refresh();
    const stop = watchSaves((n) => {
      if (n.book) refresh();
    });
    return () => {
      stop();
      live = false;
    };
  }, []);
  return () => fileMenu(editor, file, recent);
}
