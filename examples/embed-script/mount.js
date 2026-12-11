// `UsualOffice.mount`: an editor in an element of the page, for a Word file the page fetches.
const status = document.getElementById('status');
const download = document.getElementById('download');

const editor = UsualOffice.mount(document.getElementById('app'), {
  file: '/files/1-resume.docx',
  storage: 'memory',
  author: { id: 'ada', name: 'Ada' },
  onChange: (change) => {
    status.textContent = change.own ? 'Edited' : 'Changed elsewhere';
  },
});

editor.ready.then(
  () => {
    status.textContent = 'Ready';
    download.disabled = false;
  },
  (error) => {
    status.textContent = `Could not open the file: ${error.message}`;
  },
);

download.addEventListener('click', async () => {
  const blob = await editor.export('docx');
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = 'resume.docx';
  link.click();
  URL.revokeObjectURL(link.href);
});

// For the browser test (apps/web/e2e/embed-script.spec.ts).
window.editor = editor;
