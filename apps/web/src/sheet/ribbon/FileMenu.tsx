// The File menu: Excel's opens a menu, not a tab (see spec/reference/excel/23-file-menu.jpg).
// At its top, where the file is saved; then New ›, Open ›, Share ›, Create a Copy ›, Export ›,
// Print | Rename, Move File, Version History, Info ›, Options ›. What needs accounts (Share,
// Move File) is there, greyed, as Excel shows what you cannot do.

import { Workbook } from '@usual-office/core';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';

import { printDocument } from '../../doc/print.ts';
import { DOCX_TYPE } from '../../file/docx.ts';
import { importFile } from '../../file/transfer.ts';
import { navigate } from '../../route.ts';
import { addFiles, type FileRecord, keepStorage, lastOpened, listFiles } from '../../storage.ts';
import { type Editor, useEditor } from '../editor.tsx';
import { type FileInfo, useFileInfo } from '../fileInfo.ts';
import { openPanel } from '../panels.ts';
import { showToastWhenOpened } from '../toast.tsx';
import { openVersionHistory } from '../versions/VersionHistory.tsx';
import { RibbonDialog, RibbonField } from './controls.tsx';
import { fileName, saveBlob, saveWorkbook } from './download.ts';
import { openDialog } from './hosts.tsx';
import { Icon } from './Icon.tsx';
import type { MenuEntry } from './menu.tsx';
import { TEMPLATES, templateFile } from './templates.ts';
import './file-menu.css';
import { Select } from './Select.tsx';

/** How many recent files Open lists, as Excel's. */
const RECENT = 10;

/**
 * The File menu's entries, made when it opens. The workspace's files are read again each time
 * it opens, for Open's recent files.
 */
export function useFileMenu(open: boolean): () => MenuEntry[] {
  const editor = useEditor();
  const file = useFileInfo();
  const [recent, setRecent] = useState<FileRecord[]>([]);
  // The editor is a new object each change; the files are read once per opening.
  const latest = useRef(editor);
  useLayoutEffect(() => {
    latest.current = editor;
  });
  useEffect(() => {
    if (!open) return;
    let live = true;
    void listFiles().then(
      (files) => {
        if (live) setRecent(files.toSorted((a, b) => lastOpened(b) - lastOpened(a)));
      },
      (cause: unknown) => {
        if (live) reportTo(latest.current, cause);
      },
    );
    return () => {
      live = false;
    };
  }, [open]);
  return () => fileMenu(editor, file, recent);
}

/** Shows what went wrong with the file where the editor shows a refused change. */
export function reportTo(editor: Pick<Editor, 'setError'>, cause: unknown) {
  // No operation was refused: `setCell` is what the editor names when it cannot say which.
  editor.setError({ operation: 'setCell', message: errorText(cause) });
}

function errorText(cause: unknown) {
  return cause instanceof Error ? cause.message : String(cause);
}

/** A CSV field, quoted when it must be. */
const quote = (text: string) => (/[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text);

/** The open sheet as CSV, as it shows (Excel's CSV UTF-8, with its byte order mark). */
export function sheetCsv(editor: Editor): string {
  const cells = editor.workbook.cells(editor.sheet);
  const rows = new Map<number, Map<number, string>>();
  let lastCol = -1;
  for (const cell of cells) {
    if (cell.display === '') continue;
    let row = rows.get(cell.row);
    if (row === undefined) rows.set(cell.row, (row = new Map()));
    row.set(cell.col, cell.display);
    lastCol = Math.max(lastCol, cell.col);
  }
  const lastRow = Math.max(-1, ...rows.keys());
  const lines: string[] = [];
  for (let r = 0; r <= lastRow; r++) {
    const row = rows.get(r);
    const fields: string[] = [];
    for (let c = 0; c <= lastCol; c++) fields.push(quote(row?.get(c) ?? ''));
    lines.push(fields.join(','));
  }
  return `﻿${lines.join('\r\n')}${lines.length > 0 ? '\r\n' : ''}`;
}

async function addAndOpen(record: FileRecord, report: (cause: unknown) => void) {
  try {
    await addFiles([record]);
    void keepStorage().catch(report);
    navigate({ page: record.kind === 'sheet' ? 'sheet' : 'file', id: record.id });
  } catch (cause) {
    report(cause);
  }
}

function newSheetRecord(name: string, content: string): FileRecord {
  const now = Date.now();
  return {
    id: crypto.randomUUID(),
    kind: 'sheet',
    name,
    content,
    createdAt: now,
    updatedAt: now,
  };
}

/** Opens the device's file picker; the file chosen is added to the workspace and opened. */
function openFromDevice(report: (cause: unknown) => void) {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = `.usheet,application/json,.docx,${DOCX_TYPE}`;
  input.hidden = true;
  input.addEventListener('cancel', () => input.remove());
  input.addEventListener('change', () => {
    const chosen = input.files?.[0];
    input.remove();
    if (chosen === undefined) return;
    void importFile(chosen, Date.now()).then(({ record, note }) => {
      // What a .docx had that its document does not, said as it opens (DOCS-FILE-011).
      if (note !== undefined) showToastWhenOpened(note);
      return addAndOpen(record, report);
    }, report);
  });
  // In the page while the picker is open, as browsers expect of a file input.
  document.body.append(input);
  input.click();
}

const workspace = () => navigate({ page: 'workspace' });

/** Export's Word file, while a document's tab is open (DOCS-FILE-010). */
function docxEntry(editor: Editor): MenuEntry[] {
  const tab = editor.sheets.find((s) => s.id === editor.sheet);
  if (tab?.kind !== 'doc') return [];
  return [
    {
      label: 'Download as Word Document (.docx)',
      icon: 'layout:docx',
      run: () =>
        saveBlob(
          new Blob([editor.workbook.docx(tab.id)], { type: DOCX_TYPE }),
          fileName(tab.name, 'docx'),
        ),
    },
  ];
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

/** A size as Excel's Info shows it: bytes, KB or MB. */
export function sizeText(bytes: number) {
  if (bytes < 1024) return `${bytes} bytes`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 102.4) / 10} KB`;
  return `${Math.round(bytes / 104_857.6) / 10} MB`;
}

function InfoCard({ file, editor }: { file: FileInfo | undefined; editor: Editor }) {
  const rows: [string, string][] = [
    ['Name', file?.name ?? ''],
    ['Location', 'This device'],
    ['Size', sizeText(new Blob([editor.workbook.toJson()]).size)],
    ['Sheets', String(editor.sheets.length)],
    ...(file === undefined
      ? []
      : ([
          ['Created', when(file.createdAt)],
          ['Modified', when(file.updatedAt)],
        ] as [string, string][])),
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

/** Excel's Rename: the File name box with the name selected, OK and Cancel. */
function RenameDialog({
  name,
  rename,
  close,
}: {
  name: string;
  rename: (name: string) => void;
  close: () => void;
}) {
  const [draft, setDraft] = useState(name);
  const box = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => box.current?.select(), []);
  const typed = draft.trim();
  return (
    <RibbonDialog
      title="Rename"
      className="x-rename-dialog"
      close={close}
      action="OK"
      disabled={typed === ''}
      submit={() => {
        if (typed !== name) rename(typed);
        close();
      }}
    >
      <RibbonField label="File name">
        <input ref={box} value={draft} onChange={(e) => setDraft(e.currentTarget.value)} />
      </RibbonField>
    </RibbonDialog>
  );
}

/** Options › Regional Format Settings: the locale numbers and dates are shown in. */
function RegionalDialog({ close }: { close: () => void }) {
  return (
    <RibbonDialog
      title="Regional Format Settings"
      className="x-regional-dialog"
      close={close}
      action="OK"
      submit={close}
    >
      <RibbonField label="Locale">
        <Select defaultValue="en-US">
          <option value="en-US">English (United States)</option>
        </Select>
      </RibbonField>
      <p className="x-dialog-note">
        Numbers, dates and times are shown as in English (United States), the only locale for now.
      </p>
    </RibbonDialog>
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
  recent: FileRecord[],
): MenuEntry[] {
  const report = (cause: unknown) => reportTo(editor, cause);
  const name = file?.name ?? 'Untitled workbook';
  const tab = editor.sheets.find((sheet) => sheet.id === editor.sheet);
  const documentName = tab?.kind === 'doc' ? tab.name : undefined;
  const others = recent.filter((entry) => entry.id !== file?.id).slice(0, RECENT);
  return [
    {
      type: 'custom',
      label: 'Saved',
      render: () => (
        <div
          className="x-file-saved"
          data-state={file?.status === 'Not saved' ? 'failed' : undefined}
        >
          <Icon icon={file?.status === 'Not saved' ? 'file:not-saved' : 'layout:device-saved'} />
          <span>{savedLine(file?.status)}</span>
        </div>
      ),
    },
    {
      label: 'New',
      icon: 'layout:new',
      submenu: () => [
        { type: 'heading', label: 'New' },
        {
          label: 'Blank workbook',
          icon: 'layout:workbook',
          run: () => {
            using workbook = Workbook.create();
            void addAndOpen(newSheetRecord('Untitled workbook', workbook.toJson()), report);
          },
        },
        { type: 'heading', label: 'Templates' },
        ...TEMPLATES.map((template): MenuEntry => ({
          label: template.label,
          icon: template.icon,
          keywords: [`${template.label} template`, template.name],
          run: () => void addAndOpen(newSheetRecord(template.name, templateFile(template)), report),
        })),
      ],
    },
    {
      label: 'Open',
      icon: 'layout:open',
      submenu: () => [
        { type: 'heading', label: 'Recent' },
        ...(others.length === 0
          ? [{ label: 'No recent files', disabled: true }]
          : others.map((entry): MenuEntry => ({
              label: entry.name,
              icon: entry.kind === 'sheet' ? 'layout:recent-file' : 'layout:paper',
              note: openedNote(lastOpened(entry)),
              run: () =>
                navigate({ page: entry.kind === 'sheet' ? 'sheet' : 'file', id: entry.id }),
            }))),
        { type: 'divider' },
        {
          label: 'Open from this device…',
          icon: 'layout:upload',
          run: () => openFromDevice(report),
        },
        { label: 'Browse', icon: 'file:browse', run: workspace },
      ],
    },
    { type: 'divider' },
    { label: 'Share', icon: 'layout:share', disabled: true, submenu: [] },
    {
      label: 'Create a Copy',
      icon: 'layout:create-copy',
      submenu: () => [
        {
          label: 'Download a copy',
          icon: 'layout:download',
          run: () => saveWorkbook(editor.workbook.toJson(), name),
        },
        {
          label: 'Create a copy in the workspace',
          icon: 'layout:workspace-copy',
          run: () =>
            void addAndOpen(newSheetRecord(`Copy of ${name}`, editor.workbook.toJson()), report),
        },
      ],
    },
    {
      label: 'Export',
      icon: 'layout:export',
      submenu: () => [
        {
          label: 'Download as Workbook (.usheet)',
          icon: 'layout:download',
          run: () => saveWorkbook(editor.workbook.toJson(), name),
        },
        ...docxEntry(editor),
        {
          label: 'Download as CSV UTF-8 (.csv)',
          icon: 'layout:csv',
          run: () =>
            saveBlob(
              new Blob([sheetCsv(editor)], { type: 'text/csv;charset=utf-8' }),
              fileName(
                `${name} - ${editor.sheets.find((s) => s.id === editor.sheet)?.name ?? ''}`,
                'csv',
              ),
            ),
        },
        {
          label: 'Download as PDF (.pdf)',
          icon: 'layout:pdf',
          run:
            documentName === undefined
              ? () => openPanel('print')
              : () => printDocument(documentName),
        },
      ],
    },
    {
      label: 'Print',
      icon: 'layout:print-blue',
      run: documentName === undefined ? () => openPanel('print') : () => printDocument(),
    },
    { type: 'divider' },
    {
      label: 'Rename',
      icon: 'layout:rename',
      run: () =>
        openDialog((close) => (
          <RenameDialog name={name} rename={(next) => file?.rename(next)} close={close} />
        )),
    },
    { label: 'Move File', icon: 'layout:move-file', disabled: true },
    {
      label: 'Version History',
      icon: 'layout:version-history',
      disabled: file === undefined,
      run: () => {
        if (file !== undefined)
          openVersionHistory({ fileId: file.id, current: file.current, report });
      },
    },
    {
      label: 'Info',
      icon: 'layout:info',
      submenu: () => [
        { type: 'heading', label: 'Info' },
        {
          type: 'custom',
          label: 'File info',
          render: () => <InfoCard file={file} editor={editor} />,
        },
        { type: 'divider' },
        { label: 'Open file location', icon: 'file:folder', run: workspace },
      ],
    },
    {
      label: 'Options',
      icon: 'layout:options',
      submenu: () => [
        {
          label: 'Regional Format Settings…',
          icon: 'layout:regional',
          run: () => openDialog((close) => <RegionalDialog close={close} />),
        },
      ],
    },
  ];
}
