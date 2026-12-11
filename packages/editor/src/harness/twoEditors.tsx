// Two workbooks' editors on one page, for the browser test that they share nothing
// (apps/web/e2e/two-editors.spec.ts): `?a=<book>&b=<book>`.
import { StrictMode, useState } from 'react';
import { createRoot } from 'react-dom/client';

import { configure } from '@usual-office/session';
import { indexedDbBackend } from '@usual-office/session/indexeddb';

import { currentAuthor, revokeImageUrls, WorkbookEditor, type Address } from '../index.ts';
import '../fonts.css';
import '../styles.css';

configure({
  backend: indexedDbBackend({ name: 'usual-office-documents' }),
  authorName: currentAuthor,
  assetsReleased: (live) => void revokeImageUrls(live),
});

function Pane({ name, book }: { name: string; book: string }) {
  const [tab, setTab] = useState<Omit<Address, 'book'>>();
  const [left, setLeft] = useState(false);
  return (
    <section aria-label={name} className="two-editors-pane">
      {left ? (
        <p>Closed</p>
      ) : (
        <WorkbookEditor
          book={book}
          tab={tab}
          onTabChange={({ book: _book, ...address }) => setTab(address)}
          onClose={() => setLeft(true)}
        />
      )}
    </section>
  );
}

const params = new URLSearchParams(window.location.search);
const root = document.getElementById('root');
if (!root) throw new Error('The harness has no #root.');
createRoot(root).render(
  <StrictMode>
    <Pane name="Editor A" book={params.get('a') ?? ''} />
    <Pane name="Editor B" book={params.get('b') ?? ''} />
  </StrictMode>,
);
