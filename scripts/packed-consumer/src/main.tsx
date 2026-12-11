// A page of the editor as a project outside the repository writes it, from the packed packages
// (scripts/check-packed.sh).
import { createRoot } from 'react-dom/client';
import { currentAuthor, importFile, revokeImageUrls, WorkbookEditor } from '@usual-office/editor';
import '@usual-office/editor/fonts.css';
import '@usual-office/editor/style.css';
import { configure } from '@usual-office/session';
import { indexedDbBackend } from '@usual-office/session/indexeddb';

configure({
  backend: indexedDbBackend({ name: 'packtest' }),
  authorName: currentAuthor,
  assetsReleased: (live) => void revokeImageUrls(live),
});
const { book, tab } = await importFile();
const root = document.getElementById('root');
if (!root) throw new Error('No #root');
createRoot(root).render(<WorkbookEditor book={book} tab={{ id: tab }} />);
