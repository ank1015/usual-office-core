// The app's own bar above the editor: open a file, download the document. The editor keeps its
// ribbon and status bar; the app gives up the editor's title bar and File menu for its own bar.

import { Suspense, use, useRef, useState, type RefObject } from 'react';

import {
  currentAuthor,
  importFile,
  WorkbookEditor,
  type WorkbookEditorHandle,
} from '@usual-office/editor';
import { openWorkbook, type Session } from '@usual-office/session';
import { indexedDbBackend } from '@usual-office/session/indexeddb';

const CHROME = { header: false, fileMenu: false } as const;

// Where the app keeps workbooks: this device's IndexedDB, under the app's own name.
const backend = indexedDbBackend({ name: 'react-app' });
const author = { id: 'react-app-user', kind: 'person', name: currentAuthor() } as const;

type Opening = Promise<{ session: Session; tab: string } | { failed: string }>;

/** A file kept as a new workbook on the device, or a blank document with none, and opened. */
const opening = (file?: File): Opening =>
  importFile(backend, file)
    .then(async ({ book, tab }) => ({
      session: await openWorkbook({ backend, id: book, author, lazy: true }),
      tab,
    }))
    .catch((error: unknown) => ({ failed: String(error) }));

export function App() {
  const [opened, setOpened] = useState(() => opening());
  // The workbook shown before is closed once another is opened.
  const open = (file?: File) => {
    const before = opened;
    setOpened(opening(file));
    void before.then((was) => {
      if ('session' in was) void was.session.close();
    });
  };
  const editor = useRef<WorkbookEditorHandle>(null);

  const download = async () => {
    const blob = await editor.current?.export('docx');
    if (!blob) return;
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = 'Document.docx';
    link.click();
    URL.revokeObjectURL(link.href);
  };

  return (
    <div className="app">
      <header className="app-bar">
        <label>
          Open…
          <input
            type="file"
            accept=".docx,.xlsx,.pptx,.uoffice"
            onChange={(event) => open(event.target.files?.[0])}
          />
        </label>
        <button type="button" onClick={() => void download()}>
          Download .docx
        </button>
      </header>
      <Suspense fallback={<p className="app-note">Opening…</p>}>
        <Editor opened={opened} editor={editor} />
      </Suspense>
    </div>
  );
}

function Editor({
  opened,
  editor,
}: {
  opened: Opening;
  editor: RefObject<WorkbookEditorHandle | null>;
}) {
  const workbook = use(opened);
  if ('failed' in workbook)
    return (
      <p className="app-note" role="alert">
        {workbook.failed}
      </p>
    );
  return (
    <WorkbookEditor
      key={workbook.session.id}
      ref={editor}
      className="app-editor"
      session={workbook.session}
      tab={{ id: workbook.tab }}
      chrome={CHROME}
    />
  );
}
