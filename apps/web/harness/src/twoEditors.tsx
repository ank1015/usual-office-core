// Two workbooks' editors on one page, for the browser test that they share nothing
// (apps/web/e2e/two-editors.spec.ts): `?a=<book>&b=<book>`.
import { StrictMode, useState } from 'react';
import { createRoot } from 'react-dom/client';

import { WorkbookEditor, type Address } from '@usual-office/editor';
import '@usual-office/editor/fonts.css';
import '@usual-office/editor/style.css';
import { Opened } from './session.tsx';

function Pane({ name, book }: { name: string; book: string }) {
  const [tab, setTab] = useState<Omit<Address, 'book'>>();
  const [left, setLeft] = useState(false);
  return (
    <section aria-label={name} className="two-editors-pane">
      {left ? (
        <p>Closed</p>
      ) : (
        <Opened book={book}>
          {(session) => (
            <WorkbookEditor
              session={session}
              tab={tab}
              onTabChange={({ book: _book, ...address }) => setTab(address)}
              onClose={() => setLeft(true)}
            />
          )}
        </Opened>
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
