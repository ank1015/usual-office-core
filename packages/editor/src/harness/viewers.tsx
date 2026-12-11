// The read-only viewers on one page, for their browser test (apps/web/e2e/viewers.spec.ts):
// `?book=<book>&tab=<tab>`, `tab` given again for several at once, each shown by the viewer of
// its kind. `&page=<n>`, `&scale=<s>` and `&width=<px>` are given to each; `&editor` shows the
// workbook's editor beside them, at the first tab.
import { StrictMode, useState } from 'react';
import { createRoot } from 'react-dom/client';

import type { Session } from '@usual-office/session';

import { CanvasView } from '../canvas.tsx';
import { DocumentView } from '../docs.tsx';
import { WorkbookEditor, type Address } from '../index.ts';
import { SheetView } from '../sheets.tsx';
import { SlidesView } from '../slides.tsx';
import '../fonts.css';
import '../styles.css';
import { canvasKind, tabFiles, type TabFile as FileRecord } from '../workbook/files.ts';
import { useOpened } from './session.tsx';

const params = new URLSearchParams(window.location.search);
const book = params.get('book') ?? '';
const tabs = params.getAll('tab');
const number = (name: string) => (params.has(name) ? Number(params.get(name)) : undefined);
const shown = { page: number('page'), scale: number('scale'), width: number('width') };

function kindOf(file: FileRecord) {
  if (file.sheet) return 'Sheet';
  if (canvasKind(file.kind)) return 'Canvas';
  if (file.kind === 'slides') return 'Presentation';
  return 'Document';
}

function Viewer({ session, file }: { session: Session; file: FileRecord }) {
  const kind = kindOf(file);
  const props = { session, tab: file.id, scale: shown.scale, width: shown.width };
  return (
    <section aria-label={`${kind} ${file.name}`} className="viewer-pane">
      <h2>{file.name}</h2>
      {kind === 'Sheet' ? (
        <SheetView {...props} page={shown.page} />
      ) : kind === 'Canvas' ? (
        <CanvasView {...props} page={shown.page} />
      ) : kind === 'Presentation' ? (
        <SlidesView {...props} slide={shown.page} />
      ) : (
        <DocumentView {...props} page={shown.page} />
      )}
    </section>
  );
}

function Editor({ session }: { session: Session }) {
  const [tab, setTab] = useState<Omit<Address, 'book'>>(tabs[0] ? { id: tabs[0] } : {});
  return (
    <section aria-label="Editor" className="viewer-pane">
      <WorkbookEditor
        session={session}
        tab={tab}
        onTabChange={({ book: _book, ...address }) => setTab(address)}
      />
    </section>
  );
}

function Viewers() {
  // One session for every viewer and the editor: they show the same copy.
  const session = useOpened(book);
  if (!session) return null;
  const files = tabFiles(session);
  return (
    <>
      {tabs.map((tab) => {
        const file = files.find((f) => f.id === tab);
        return file ? (
          <Viewer key={tab} session={session} file={file} />
        ) : (
          <p key={tab}>No tab {tab}</p>
        );
      })}
      {params.has('editor') ? <Editor session={session} /> : null}
    </>
  );
}

const root = document.getElementById('root');
if (!root) throw new Error('The harness has no #root.');
createRoot(root).render(
  <StrictMode>
    <Viewers />
  </StrictMode>,
);
