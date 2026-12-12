// `UsualOffice.frame`: the same calls, to an editor in an iframe. Its files come from another
// origin (`?from=`), as they would from a site of the editor's own: the page's window and its
// storage hold nothing of the editor's.
const from = new URLSearchParams(location.search).get('from') ?? location.origin;
const status = document.getElementById('status');

// The page has fetched the file itself: the frame is given its bytes.
const bytes = await fetch('/files/1-resume.docx').then((r) => r.arrayBuffer());
const editor = UsualOffice.frame(document.getElementById('app'), {
  file: bytes,
  name: 'resume.docx',
  assetsUrl: `${from}/vendor/usual-office/`,
  onChange: () => (status.textContent = 'Edited'),
});
editor.ready.then(
  () => (status.textContent = 'Ready'),
  (error) => (status.textContent = `Could not open the file: ${error.message}`),
);
window.editor = editor;
