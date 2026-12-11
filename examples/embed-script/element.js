// `<usual-office-workbook>`: its events, and its editor's handle as `element.editor`.
const element = document.querySelector('usual-office-workbook');
const status = document.getElementById('status');
element.addEventListener('ready', () => (status.textContent = 'Ready'));
element.addEventListener('error', (event) => (status.textContent = String(event.detail)));
element.addEventListener('change', () => (status.textContent = 'Edited'));
