// One workbook's editor as a host embeds it, for the browser test of its props
// (apps/web/e2e/embed.spec.ts): `?book=<book>`, `&bare` for no chrome, `&fonts` to offer
// Google Fonts, `&mode=<mode>`. What the editor asks of its host is written into `#calls`.
import { StrictMode, useState } from 'react';
import { createRoot } from 'react-dom/client';

import { configure } from '@usual-office/session';
import { indexedDbBackend } from '@usual-office/session/indexeddb';

import {
  currentAuthor,
  googleFonts,
  revokeImageUrls,
  WorkbookEditor,
  type Address,
  type EditorChrome,
  type EditorMode,
  type EditorServices,
} from '../index.ts';
import '../fonts.css';
import '../styles.css';

configure({
  backend: indexedDbBackend({ name: 'usual-office-documents' }),
  authorName: currentAuthor,
  assetsReleased: (live) => void revokeImageUrls(live),
});

const params = new URLSearchParams(window.location.search);
const bare: EditorChrome = {
  header: false,
  ribbon: 'none',
  tabBar: false,
  fileMenu: false,
  statusBar: false,
};

function Host() {
  const [tab, setTab] = useState<Omit<Address, 'book'>>();
  const [calls, setCalls] = useState<string[]>([]);
  const call = (what: string) => setCalls((done) => [...done, what]);
  const [services] = useState<EditorServices>(() => ({
    ...(params.has('fonts') && { fonts: googleFonts() }),
    openLink: (href) => call(`openLink ${href}`),
    print: () => call('print'),
    linkTo: (address) => `https://host.example/${address.book}/${address.id ?? ''}`,
  }));
  return (
    <>
      <output id="calls" aria-label="Host calls">
        {calls.join('\n')}
      </output>
      <div className="embed-editor">
        <WorkbookEditor
          book={params.get('book') ?? ''}
          tab={tab}
          {...(params.has('bare') && { chrome: bare })}
          mode={(params.get('mode') ?? 'edit') as EditorMode}
          services={services}
          onTabChange={({ book: _book, ...address }) => setTab(address)}
          onClose={() => call('close')}
        />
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
