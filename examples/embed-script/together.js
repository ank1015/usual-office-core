// Two editors on one page, each a different person, over one storage: the device's IndexedDB.
// The first opens a Word file, which becomes a workbook in storage; the second opens that
// workbook by its ID (`book`). Each follows the other's changes as they are saved. The
// workbook's ID is kept in the address, so a reload opens it again as it was left.

const status = document.getElementById('status');
const left = document.getElementById('left');
const right = document.getElementById('right');

let book = location.hash.slice(1) || undefined;

const ada = UsualOffice.mount(left, {
  ...(book ? { book } : { file: '/files/1-resume.docx' }),
  storage: 'indexeddb',
  author: { id: 'ada', name: 'Ada' },
  onChange: (change) => {
    if (!change.own) status.textContent = "Ada's editor shows a change Grace made";
  },
});

try {
  ({ book } = await ada.ready);
  history.replaceState(null, '', `#${book}`);
} catch (error) {
  // A workbook named in the address that this device no longer has: start from the file.
  status.textContent = `Could not open it (${error.message}): starting again`;
  location.replace(location.pathname);
  throw error;
}

const grace = UsualOffice.mount(right, {
  book,
  storage: 'indexeddb',
  author: { id: 'grace', name: 'Grace' },
  onChange: (change) => {
    if (!change.own) status.textContent = "Grace's editor shows a change Ada made";
  },
});
await grace.ready;
status.textContent = `Both open: workbook ${book.slice(0, 8)}…. Type in either one.`;

document.getElementById('reload').addEventListener('click', () => location.reload());
document.getElementById('fresh').addEventListener('click', () => {
  location.replace(location.pathname);
});

window.editors = { ada, grace };
