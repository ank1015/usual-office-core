// A page with one workbook's editor and the CRM extension (`crm.tsx`): `?book=<id>` opens a
// workbook of this browser, and without it the page makes a new one.

import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';

import { Document, load } from '@usual-office/core';
import { currentAuthor, revokeImageUrls, WorkbookEditor } from '@usual-office/editor';
import '@usual-office/editor/fonts.css';
import '@usual-office/editor/style.css';
import { configure } from '@usual-office/session';
import { createWorkbook, indexedDbBackend } from '@usual-office/session/indexeddb';

import { crm } from './crm.tsx';

configure({
  backend: indexedDbBackend({ name: 'usual-office-documents' }),
  authorName: currentAuthor,
  assetsReleased: (live) => void revokeImageUrls(live),
});

const extensions = [crm];

async function workbook(): Promise<string> {
  const params = new URLSearchParams(window.location.search);
  const given = params.get('book');
  if (given) return given;
  await load({ engines: ['book', 'docs'] });
  using blank = Document.create();
  const file = await createWorkbook(blank.toJson());
  params.set('book', file.book);
  history.replaceState(null, '', `?${params}`);
  return file.book;
}

const root = document.getElementById('root');
if (!root) throw new Error('The page has no #root.');
// Not awaited at the top: the editor's chunks, loaded later, may import this module's.
void workbook().then((book) =>
  createRoot(root).render(
    <StrictMode>
      <WorkbookEditor book={book} extensions={extensions} />
    </StrictMode>,
  ),
);
