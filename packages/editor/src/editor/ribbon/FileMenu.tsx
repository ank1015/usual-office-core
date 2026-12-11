// The File menu, as Word's on the web: at its top, where the file is saved; then New ›, Open ›,
// Create a Copy ›, Export ›, Print | Rename, Delete, Info ›, Options ›. Files live in this
// browser, so Share and Move File, which need an account, are left out.

import { load } from '@usual-office/core';
import { Document as LocalDocument } from '@usual-office/core/docs';
import { Sheets } from '@usual-office/core/sheets';
import { useContext, useEffect, useState } from 'react';

import { openEditLinks } from '../../dataLinks/dialogs.tsx';
import { openAutoCorrectOptions } from '../../doc/AutoCorrectOptions.tsx';
import { type DocState, useDocState } from '../../doc/docState.ts';
import { DeleteDialog } from '../../file/DeleteDialog.tsx';
import { DOCX_TYPE } from '../../file/docx.ts';
import { documentMarkdown, documentText } from '../../file/exportText.ts';
import { openFromDevice } from '../../file/openFromDevice.ts';
import { writeWordFile } from '../../file/writeWordFile.ts';
import {
  downloadGoogleFontsWhenUsed,
  setDownloadGoogleFontsWhenUsed,
} from '../../fonts/googleFonts.ts';
import {
  currentEditor,
  type EditorInstance,
  useEditorHost,
  useEditorInstance,
  useNavigate,
} from '../../host.tsx';
import type { Route } from '../../route.ts';
import { TEMPLATES, type Template } from '../../sheet/ribbon/templates.ts';
import { downloadWorkbook } from '../../file/workbookFile.ts';
import type { WorkbookSummary } from '@usual-office/core/backend';
import type { Session } from '@usual-office/session';
import { copyWorkbook, createSheetWorkbook, createWorkbook } from '../../workbook/create.ts';
import { recentWorkbooks, tabFiles } from '../../workbook/files.ts';
import { addDocument, addSheet } from '../../workbook/tabOps.ts';
import { currentAuthor, setAuthor } from '../comments/author.ts';
import { type Editor, EditorContext } from '../editor.tsx';
import { type FileInfo, useFileInfo, useFileStatus } from '../fileInfo.ts';
import { showToast } from '../toast.tsx';
import { RibbonDialog, RibbonField } from './controls.tsx';
import { fileName, saveBlob } from './download.ts';
import { openDialog } from './hosts.tsx';
import { Icon } from './Icon.tsx';
import type { MenuEntry } from './menu.tsx';
import { addBlankCanvas, addBlankHtml } from '../../canvas/shell/newCanvas.ts';
import { isBuiltIn } from '../../extensions/registry.ts';
import { openDialog as openSheetDialog } from '../../sheet/ribbon/hosts.tsx';
import { RibbonDialog as SheetDialog } from '../../sheet/ribbon/RibbonDialog.tsx';

/** How many files Open lists, as Word's. */
const RECENT = 10;

function Options({ close }: { close: () => void }) {
  const editor = useEditorInstance();
  const [name, setName] = useState(() => currentAuthor(editor));
  return (
    <RibbonDialog
      title="Options"
      close={close}
      action="OK"
      submit={() => {
        setAuthor(name, editor);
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
type Navigate = (route: Route) => void;

/** A new workbook in the session's backend, or given `into`, a new document tab of it. */
async function createAndOpen(
  navigate: Navigate,
  session: Session,
  content: string,
  into?: Session,
) {
  const file = into
    ? { book: into.id, id: (await addDocument(into, content)).id }
    : await createWorkbook(session.backend, content);
  navigate({ page: 'doc', book: file.book, id: file.id });
}

async function openTemplate(navigate: Navigate, session: Session, template: Template) {
  await Promise.all([load({ engines: ['docs'] }), load({ engines: ['sheets'] })]);
  using blank = LocalDocument.create();
  using grids = Sheets.create();
  const [sheet] = grids.sheets();
  if (!sheet) throw new Error('The new workbook has no sheet.');
  grids.apply(template.build(sheet.id));
  const tab = await createSheetWorkbook(session.backend, blank.toJson(), template.name, grids);
  navigate({ page: 'doc', book: tab.book, id: tab.id });
}

/** Opens the device's file picker; the Word file chosen becomes a document here and opens. */
export { openFromDevice } from '../../file/openFromDevice.ts';

function downloadWord(editor: Editor, name: string) {
  void writeWordFile(editor.model.workerSnapshot(), name).then(
    (bytes) => saveBlob(new Blob([bytes], { type: DOCX_TYPE }), fileName(name, 'docx')),
    report,
  );
}

function downloadText(docState: DocState, name: string, markdown: boolean) {
  const doc = docState.view().body?.doc;
  if (!doc) return;
  const text = markdown ? documentMarkdown(doc) : documentText(doc);
  const type = markdown ? 'text/markdown;charset=utf-8' : 'text/plain;charset=utf-8';
  saveBlob(new Blob([text], { type }), fileName(name, markdown ? 'md' : 'txt'));
}

/** The tab showing alone as a workbook file, named after it (DOCS-BOOK-010). */
const CANVAS_FORMATS = [
  ['png', 'Download as PNG Image (.png)', 'layout:export'],
  ['jpg', 'Download as JPEG Image (.jpg)', 'layout:export'],
  ['svg', 'Download as SVG (.svg)', 'layout:export'],
  ['pdf', 'Download as PDF (.pdf)', 'layout:pdf'],
  ['html', 'Download as Web Page (.html)', 'layout:export'],
] as const;

/** A slides tab's File › Export › This Presentation (SLIDES-TAB-005): the .pptx, and PowerPoint
 * for the web's Export. */
const SLIDES_FORMATS = [
  ['pptx', 'Download as PowerPoint (.pptx)', 'layout:download'],
  ['pdf', 'Download as PDF', 'layout:pdf'],
  ['images', 'Export to images', 'layout:export'],
] as const;

/** A slides tab's File › Print, as PowerPoint for the web's (SLIDES-TAB-005). */
const SLIDES_PRINTS = [
  ['slides', 'Print full page slides', 'slides:slides'],
  ['notes', 'Print slides with notes', 'slides:notes'],
  ['handouts', 'Print handouts', 'doc:bullets'],
] as const;

function downloadTab(session: Session, file: FileInfo) {
  void downloadWorkbook(session, file.flush, { ids: new Set([file.id]), name: file.name }).catch(
    report,
  );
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

function InfoCard({ file, session }: { file: FileInfo; session: Session }) {
  const fileStatus = useFileStatus(file.id);
  // The size, for a backend that tells it; refreshed as the workbook changes.
  const [storedBytes, setStoredBytes] = useState<number>();
  const [storedModified, setStoredModified] = useState(0);
  const [docs, setDocs] = useState(file.docs);
  useEffect(() => {
    let live = true;
    const refresh = () => {
      setDocs(tabFiles(session));
      void session.backend.size?.(session.id).then((bytes) => {
        if (live) setStoredBytes(bytes);
      }, report);
    };
    refresh();
    const stop = session.on('change', () => {
      setStoredModified(Date.now());
      refresh();
    });
    return () => {
      live = false;
      stop();
    };
  }, [session]);
  const rows: [string, string][] = [
    ['Name', file.bookName],
    ['Documents', String(docs.filter((d) => d.kind !== 'sheet').length)],
    ...(docs.some((d) => d.sheet)
      ? [['Sheets', String(docs.filter((d) => d.sheet).length)] as [string, string]]
      : []),
    ['Location', 'This device'],
    ...(storedBytes === undefined ? [] : [['Size', sizeText(storedBytes)] as [string, string]]),
    ['Created', when(Math.min(...docs.map((d) => d.createdAt)))],
    [
      'Modified',
      when(
        Math.max(
          fileStatus?.updatedAt ?? file.updatedAt,
          storedModified,
          ...docs.map((d) => d.updatedAt),
        ),
      ),
    ],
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
  editor: Editor | null,
  file: FileInfo | undefined,
  recent: readonly WorkbookSummary[],
  navigate: Navigate,
  fontsOffered: boolean,
  docState: DocState,
  instance: EditorInstance = currentEditor(),
): MenuEntry[] {
  const name = file?.name ?? 'Document';
  const session = instance.session;
  const others = recent.filter((entry) => entry.id !== file?.book).slice(0, RECENT);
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
            void load({ engines: ['docs'] })
              .then(() => {
                using blank = LocalDocument.create();
                return session && createAndOpen(navigate, session, blank.toJson());
              })
              .catch(report);
          },
        },
        ...TEMPLATES.map((template) => ({
          label: template.label,
          icon: template.icon,
          run: () => session && void openTemplate(navigate, session, template).catch(report),
        })),
        ...(file === undefined
          ? []
          : ([
              { type: 'divider' },
              {
                label: 'New Document',
                icon: 'layout:new',
                run: () => {
                  void load({ engines: ['docs'] })
                    .then(() => {
                      using blank = LocalDocument.create();
                      return session && createAndOpen(navigate, session, blank.toJson(), session);
                    })
                    .catch(report);
                },
              },
              {
                label: 'New Sheet',
                icon: 'page:sheet',
                run: () =>
                  session &&
                  void addSheet(session)
                    .then((tab) => navigate({ page: 'doc', book: session.id, id: tab.id }))
                    .catch(report),
              },
              {
                label: 'New Canvas',
                icon: 'canvas:canvas',
                run: () =>
                  session &&
                  void addBlankCanvas(session)
                    .then((tab) => navigate({ page: 'doc', book: session.id, id: tab.id }))
                    .catch(report),
              },
              {
                label: 'New HTML Page',
                icon: 'canvas:html',
                run: () =>
                  session &&
                  void addBlankHtml(session)
                    .then((tab) => navigate({ page: 'doc', book: session.id, id: tab.id }))
                    .catch(report),
              },
              {
                label: 'New Presentation',
                icon: 'slides:slides',
                run: () =>
                  session &&
                  void import('../../slides/newSlides.ts')
                    .then(({ addBlankSlides }) => addBlankSlides(session))
                    .then((tab) => navigate({ page: 'doc', book: session.id, id: tab.id }))
                    .catch(report),
              },
            ] as MenuEntry[])),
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
              label: entry.name,
              icon: 'layout:docx',
              note: openedNote(entry.openedAt ?? entry.updatedAt),
              run: () => navigate({ page: 'doc', book: entry.id }),
            }))),
        { type: 'divider' },
        {
          label: 'View all files',
          icon: 'file:see-all',
          run: () => navigate({ page: 'workspace' }),
        },
        {
          label: 'Open files from this device',
          icon: 'layout:upload',
          run: () => session && openFromDevice(navigate, { backend: session.backend }),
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
            if (file && session)
              void file
                .flush()
                .then(() => copyWorkbook(session, file.id))
                .then((copy) => navigate({ page: 'doc', ...copy }))
                .catch(report);
          },
        },
        {
          label: 'Download a copy',
          icon: 'layout:download',
          disabled: file === undefined,
          run: () => file && session && void downloadWorkbook(session, file.flush).catch(report),
        },
      ],
    },
    {
      label: 'Export',
      icon: 'layout:export',
      submenu: () => [
        ...(file?.slidesExport
          ? [
              {
                label: 'This Presentation',
                icon: 'slides:slides',
                submenu: () => [
                  ...SLIDES_FORMATS.map(([format, label, icon]) => ({
                    label,
                    icon,
                    run: () => file.slidesExport?.[format](),
                  })),
                  {
                    label: 'Download as Usual Office Workbook (.uoffice)',
                    icon: 'layout:download',
                    run: () => session && downloadTab(session, file),
                  },
                ],
              },
            ]
          : file?.canvasExport
            ? [
                {
                  label: 'This Canvas',
                  icon: 'canvas:canvas',
                  submenu: () => [
                    ...CANVAS_FORMATS.map(([format, label, icon]) => ({
                      label,
                      icon,
                      run: () => file.canvasExport?.open(format),
                    })),
                    {
                      label: 'Download as Usual Office Workbook (.uoffice)',
                      icon: 'layout:download',
                      run: () => session && downloadTab(session, file),
                    },
                  ],
                },
              ]
            : [
                {
                  label: file?.sheetExport ? 'This Sheet' : 'This Document',
                  icon: file?.sheetExport ? 'layout:active-sheet' : 'layout:docx',
                  submenu: () =>
                    file?.sheetExport
                      ? [
                          {
                            label: 'Download as Excel Workbook (.xlsx)',
                            icon: 'layout:workbook',
                            run: file.sheetExport.excel,
                          },
                          {
                            label: 'Download as CSV UTF-8 (.csv)',
                            icon: 'layout:csv',
                            run: file.sheetExport.csv,
                          },
                          {
                            label: 'Download as PDF (.pdf)',
                            icon: 'layout:pdf',
                            run: file.sheetExport.print,
                          },
                          {
                            label: 'Download as Usual Office Workbook (.uoffice)',
                            icon: 'layout:download',
                            run: () => file && session && downloadTab(session, file),
                          },
                        ]
                      : [
                          {
                            label: 'Download as Word Document (.docx)',
                            icon: 'layout:docx',
                            run: () => editor && downloadWord(editor, name),
                          },
                          {
                            label: 'Download as PDF (.pdf)',
                            icon: 'layout:pdf',
                            run: () => docState.openPrintPreview('pdf'),
                          },
                          {
                            label: 'Download as Markdown (.md)',
                            icon: 'layout:markdown',
                            run: () => downloadText(docState, name, true),
                          },
                          {
                            label: 'Download as Plain Text (.txt)',
                            icon: 'layout:text-file',
                            run: () => downloadText(docState, name, false),
                          },
                          {
                            label: 'Download as Usual Office Workbook (.uoffice)',
                            icon: 'layout:download',
                            run: () => file && session && downloadTab(session, file),
                          },
                        ],
                },
              ]),
        {
          label: 'Choose Tabs…',
          icon: 'layout:export',
          disabled: file === undefined,
          run: () => {
            if (!file) return;
            void import('../../file/ExportTabs.tsx').then(({ ExportTabsDialog }) => {
              if (file.sheetExport)
                openSheetDialog(instance, (close) => (
                  <ExportTabsDialog file={file} close={close} Dialog={SheetDialog} />
                ));
              else openDialog((close) => <ExportTabsDialog file={file} close={close} />);
            });
          },
        },
      ],
    },
    // The built-in version history's (extensions/builtIns.ts).
    ...(file?.versionHistory && isBuiltIn(instance, 'usual-office.version-history')
      ? [{ label: 'Version History', icon: 'layout:version-history', run: file.versionHistory }]
      : []),
    file?.slidesExport
      ? {
          label: 'Print',
          icon: 'layout:print-blue',
          submenu: () =>
            SLIDES_PRINTS.map(([layout, label, icon]) => ({
              label,
              icon,
              run: () => file.slidesExport?.print(layout),
            })),
        }
      : {
          label: 'Print',
          icon: 'layout:print-blue',
          run: () =>
            file?.canvasExport
              ? file.canvasExport.print()
              : file?.sheetExport
                ? file.sheetExport.print()
                : docState.openPrintPreview('print'),
        },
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
            count={file.docs.filter((d) => !d.sheet).length}
            sheets={file.docs.filter((d) => d.sheet).length}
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
              {
                type: 'custom',
                label: 'File info',
                render: () => session && <InfoCard file={file} session={session} />,
              },
              { type: 'divider' },
            ] as MenuEntry[])),
        ...(file?.sheetExport
          ? []
          : [{ label: 'Edit Links to Files', icon: 'file:link', run: () => openEditLinks() }]),
        {
          label: 'Open file location',
          icon: 'file:folder',
          run: () => navigate({ page: 'workspace' }),
        },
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
        // Only where the host offers Google Fonts (`EditorServices.fonts`).
        ...(fontsOffered
          ? [
              {
                label: 'Download Google Fonts when used',
                checked: downloadGoogleFontsWhenUsed(),
                checkRole: 'menuitemcheckbox' as const,
                icon: downloadGoogleFontsWhenUsed() ? 'checkmark' : undefined,
                run: () => setDownloadGoogleFontsWhenUsed(!downloadGoogleFontsWhenUsed()),
              },
            ]
          : []),
        ...(file?.sheetExport
          ? []
          : [{ label: 'AutoCorrect', icon: 'layout:autocorrect', run: openAutoCorrectOptions }]),
      ],
    },
  ];
}

/**
 * The File menu's entries, made when it opens. The files in this browser are read each time it
 * opens, for Open's recent files.
 */
export function useFileMenu(): () => MenuEntry[] {
  const editor = useContext(EditorContext);
  const docState = useDocState();
  const instance = useEditorInstance();
  const navigate = useNavigate();
  const fontsOffered = useEditorHost().services.fonts !== undefined;
  const file = useFileInfo();
  const [recent, setRecent] = useState<WorkbookSummary[]>([]);
  const backend = instance.session?.backend;
  useEffect(() => {
    if (!backend) return;
    let live = true;
    const refresh = () =>
      void backend.list().then((all) => {
        if (live) setRecent(recentWorkbooks(all));
      }, report);
    refresh();
    // Another workbook made, renamed or removed, for a backend that tells.
    const stop = backend.watch?.(refresh);
    return () => {
      stop?.();
      live = false;
    };
  }, [backend]);
  return () => fileMenu(editor, file, recent, navigate, fontsOffered, docState, instance);
}
