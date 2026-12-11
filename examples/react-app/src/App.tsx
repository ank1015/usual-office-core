// The app's own bar above the editor: open a file, download the document. The editor keeps its
// ribbon and status bar; the app gives up the editor's title bar and File menu for its own bar.

import { Suspense, use, useRef, useState, type RefObject } from 'react';

import {
  importFile,
  WorkbookEditor,
  type Imported,
  type WorkbookEditorHandle,
} from '@usual-office/editor';

const CHROME = { header: false, fileMenu: false } as const;

type Opening = Promise<Imported | { failed: string }>;

/** A file kept as a new workbook on the device, or a blank document with none. */
const opening = (file?: File): Opening =>
  importFile(file).catch((error: unknown) => ({ failed: String(error) }));

export function App() {
  const [opened, setOpened] = useState(() => opening());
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
            onChange={(event) => setOpened(opening(event.target.files?.[0]))}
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
      key={workbook.book}
      ref={editor}
      className="app-editor"
      book={workbook.book}
      tab={{ id: workbook.tab }}
      chrome={CHROME}
    />
  );
}
