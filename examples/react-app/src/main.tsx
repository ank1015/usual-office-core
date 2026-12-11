// The editor in a React app of its own: the app keeps workbooks on the device, opens the file
// a person picks (or a blank document), and downloads what they made. `pnpm dev` here runs it.

import { createRoot } from 'react-dom/client';

import { currentAuthor, revokeImageUrls } from '@usual-office/editor';
import '@usual-office/editor/fonts.css';
import '@usual-office/editor/style.css';
import { configure } from '@usual-office/session';
import { indexedDbBackend } from '@usual-office/session/indexeddb';

import { App } from './App.tsx';
import './app.css';

// Once per page, before any workbook opens: where workbooks are kept, and who makes changes.
configure({
  backend: indexedDbBackend({ name: 'react-app' }),
  authorName: currentAuthor,
  assetsReleased: (live) => void revokeImageUrls(live),
});

const root = document.getElementById('root');
if (!root) throw new Error('The page has no #root.');
createRoot(root).render(<App />);
