// The read-only viewers on one page, for their browser test (apps/web/e2e/viewers.spec.ts):
// `?book=<book>&tab=<tab>`, `tab` given again for several at once, each shown by the viewer of
// its kind. `&page=<n>`, `&scale=<s>` and `&width=<px>` are given to each; `&editor` shows the
// workbook's editor beside them, at the first tab, `&accent=<colour>` its theme's accent, with a
// Probe panel that reads the editor with `useEditor()`. `&show=<tab>` plays that slides tab as a
// `SlideShow`, and says when it ends. `&fonts` offers the editor one family the host serves
// itself (`fontFiles`): Acme Sans, from /test-fonts/acme.woff2.
import { StrictMode, useState } from 'react';
import { createRoot } from 'react-dom/client';

import type { Session } from '@usual-office/session';

import { CanvasView } from '@usual-office/editor/canvas';
import { DocumentView } from '@usual-office/editor/docs';
import {
  defineExtension,
  fontFiles,
  useEditor,
  WorkbookEditor,
  type Address,
  type EditorServices,
} from '@usual-office/editor';
import { SheetView } from '@usual-office/editor/sheets';
import { SlideShow, SlidesView } from '@usual-office/editor/slides';
import '@usual-office/editor/fonts.css';
import '@usual-office/editor/style.css';
import { useOpened } from './session.tsx';

const params = new URLSearchParams(window.location.search);
const book = params.get('book') ?? '';
const tabs = params.getAll('tab');
const number = (name: string) => (params.has(name) ? Number(params.get(name)) : undefined);
const shown = { page: number('page'), scale: number('scale'), width: number('width') };

type Tab = Session['workbook']['book']['value']['tabs'][number];

function kindOf(file: Tab) {
  if (file.kind === 'sheet') return 'Sheet';
  if (file.kind === 'canvas' || file.kind === 'html') return 'Canvas';
  if (file.kind === 'slides') return 'Presentation';
  return 'Document';
}

function Viewer({ session, file }: { session: Session; file: Tab }) {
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

/** A panel that reads the editor it is shown in. */
function Probe() {
  const editor = useEditor();
  return <output aria-label="Probe tab">{editor.address().id}</output>;
}

const probe = defineExtension({
  name: 'harness.probe',
  ribbon: [{ tab: 'Probe', group: 'Probe', items: [{ label: 'Probe', panel: 'harness.probe' }] }],
  panels: [{ id: 'harness.probe', title: 'Probe', render: () => <Probe /> }],
});
const extensions = [probe];
const accent = params.get('accent');
const theme = accent ? { accent } : undefined;
const services: EditorServices = params.has('fonts')
  ? {
      fonts: fontFiles([{ family: 'Acme Sans', faces: [{ url: '/test-fonts/acme.woff2' }] }], {
        name: 'House Fonts',
      }),
    }
  : {};

function Editor({ session }: { session: Session }) {
  const [tab, setTab] = useState<Omit<Address, 'book'>>(tabs[0] ? { id: tabs[0] } : {});
  return (
    <section aria-label="Editor" className="viewer-pane">
      <WorkbookEditor
        session={session}
        tab={tab}
        extensions={extensions}
        services={services}
        {...(theme && { theme })}
        onTabChange={({ book: _book, ...address }) => setTab(address)}
      />
    </section>
  );
}

function Show({ session, tab }: { session: Session; tab: string }) {
  const [ended, setEnded] = useState(false);
  return ended ? (
    <p role="status">Show ended</p>
  ) : (
    <SlideShow session={session} tab={tab} onEnd={() => setEnded(true)} />
  );
}

function Viewers() {
  // One session for every viewer and the editor: they show the same copy.
  const session = useOpened(book);
  if (!session) return null;
  const files = session.workbook.book.value.tabs;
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
      {params.get('show') ? <Show session={session} tab={params.get('show') ?? ''} /> : null}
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
