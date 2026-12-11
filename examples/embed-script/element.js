// `<usual-office-workbook>`: its events, and its editor's handle as `element.editor`.
// The page's query sets the element's attributes (`?src=` with nothing: a new document;
// `?status-bar=true`); `?loud` adds a stylesheet whose rules reach every element of the page,
// which the editor in its shadow root never meets.
const element = document.querySelector('usual-office-workbook');
const status = document.getElementById('status');
const params = new URLSearchParams(location.search);
for (const name of ['src', 'status-bar', 'tab-bar', 'ribbon', 'header', 'mode']) {
  const value = params.get(name);
  if (value === null) continue;
  if (value) element.setAttribute(name, value);
  else element.removeAttribute(name);
}
if (params.has('loud')) {
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = './loud.css';
  document.head.append(link);
}
element.addEventListener('ready', () => (status.textContent = 'Ready'));
element.addEventListener('error', (event) => (status.textContent = String(event.detail)));
element.addEventListener('change', () => (status.textContent = 'Edited'));
