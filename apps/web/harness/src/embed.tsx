// One workbook's editor as a host embeds it, for the browser test of its props
// (apps/web/e2e/embed.spec.ts): `?book=<book>`, `&tab=<tab>` to show first, `&bare` for no
// chrome, `&fonts` to offer Google Fonts, `&mode=<mode>`, `&stub-comments` for the built-in
// comments replaced by a stub, `&replace=find,links,version-history,changes` for those
// built-ins replaced by empty ones.
// What the editor asks of its host is written into `#calls`.
import { StrictMode, useState } from 'react';
import { createRoot } from 'react-dom/client';

import {
  defineExtension,
  type Extension,
  googleFonts,
  WorkbookEditor,
  type Address,
  type EditorChrome,
  type EditorMode,
  type EditorServices,
} from '@usual-office/editor';
import '@usual-office/editor/fonts.css';
import '@usual-office/editor/style.css';
import { Opened } from './session.tsx';

const params = new URLSearchParams(window.location.search);
const bare: EditorChrome = {
  header: false,
  ribbon: 'none',
  tabBar: false,
  fileMenu: false,
  statusBar: false,
};

/** The host's own comments in place of the editor's: a group on Review and a context menu item,
 * which tell the host (`#calls`). */
function stubComments(call: (what: string) => void): Extension {
  return defineExtension({
    name: 'usual-office.comments',
    commands: {
      'host.comment': {
        label: 'Comment in Host',
        run: (context) => call(`comment ${context.kind ?? ''}`),
      },
    },
    ribbon: [
      {
        tab: 'review',
        group: 'Host Comments',
        items: [{ command: 'host.comment', label: 'Comment in Host' }],
      },
    ],
    contextMenu: [
      { when: 'docs.text', command: 'host.comment' },
      { when: 'sheets.cell', command: 'host.comment' },
      { when: 'slides.object', command: 'host.comment' },
      { when: 'canvas.element', command: 'host.comment' },
    ],
  });
}

/** `&replace=find,links`: those built-ins (`usual-office.find`…) replaced by empty extensions,
 * as a host turns them off. */
function replaced(): Extension[] {
  const names = (params.get('replace') ?? '').split(',').filter((name) => name !== '');
  return names.map((name) => defineExtension({ name: `usual-office.${name}` }));
}

function Host() {
  // `?tab=`: the tab to show first; else the editor shows the one last shown.
  const [tab, setTab] = useState<Omit<Address, 'book'> | undefined>(() => {
    const id = params.get('tab');
    return id ? { id: decodeURIComponent(id) } : undefined;
  });
  const [calls, setCalls] = useState<string[]>([]);
  const call = (what: string) => setCalls((done) => [...done, what]);
  const [services] = useState<EditorServices>(() => ({
    ...(params.has('fonts') && { fonts: googleFonts() }),
    openLink: (href) => call(`openLink ${href}`),
    print: () => call('print'),
    linkTo: (address) => `https://host.example/${address.book}/${address.id ?? ''}`,
  }));
  const [extensions] = useState(() => [
    ...(params.has('stub-comments') ? [stubComments(call)] : []),
    ...replaced(),
  ]);
  return (
    <>
      <output id="calls" aria-label="Host calls">
        {calls.join('\n')}
      </output>
      <div className="embed-editor">
        <Opened book={params.get('book') ?? ''}>
          {(session) => (
            <WorkbookEditor
              session={session}
              tab={tab}
              {...(params.has('bare') && { chrome: bare })}
              mode={(params.get('mode') ?? 'edit') as EditorMode}
              services={services}
              extensions={extensions}
              onTabChange={({ book: _book, ...address }) => setTab(address)}
              onClose={() => call('close')}
            />
          )}
        </Opened>
      </div>
    </>
  );
}

const root = document.getElementById('root');
if (!root) throw new Error('The harness has no #root.');
createRoot(root).render(
  <StrictMode>
    <Host />
  </StrictMode>,
);
