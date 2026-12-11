// A page with one workbook's editor and the CRM extension (`crm.tsx`): `?book=<id>` opens a
// workbook of this browser, and without it the page makes a new one.

import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';

import { currentAuthor, importFile, WorkbookEditor } from '@usual-office/editor';
import '@usual-office/editor/fonts.css';
import '@usual-office/editor/style.css';
import { openWorkbook } from '@usual-office/session';
import { indexedDbBackend } from '@usual-office/session/indexeddb';

import { crm } from './crm.tsx';

// The app's own database: a workbook made in the app opens here too.
const backend = indexedDbBackend({ name: 'usual-office-documents' });
const extensions = [crm];

async function workbook(): Promise<string> {
  const params = new URLSearchParams(window.location.search);
  const given = params.get('book');
  if (given) return given;
  const { book } = await importFile(backend);
  params.set('book', book);
  history.replaceState(null, '', `?${params}`);
  return book;
}

const root = document.getElementById('root');
if (!root) throw new Error('The page has no #root.');
// Not awaited at the top: the editor's chunks, loaded later, may import this module's.
void workbook()
  .then((id) =>
    openWorkbook({
      backend,
      id,
      author: { id: 'crm-user', kind: 'person', name: currentAuthor() },
      lazy: true,
    }),
  )
  .then((session) =>
    createRoot(root).render(
      <StrictMode>
        <WorkbookEditor session={session} extensions={extensions} />
      </StrictMode>,
    ),
  );
