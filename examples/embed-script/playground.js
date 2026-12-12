// The playground: every option of the embed and every call of its handle, for each of the three
// ways in (contracts/embed.md). Open makes the editor again from the form; the code panel shows
// what a page would write for it, and the log shows what the editor tells the page.

const form = document.getElementById('controls');
const stage = document.getElementById('stage');
const status = document.getElementById('status');
const code = document.getElementById('code');
const log = document.getElementById('log');
const commands = document.getElementById('commands');
const ran = document.getElementById('ran');
const handleButtons = [...document.querySelectorAll('[data-export], #selection, #focus, #run')];

/** The editor shown: its handle, and how to take it out of the page. */
let current;

/** What the form says, as the embed's options (`file` and `name` aside). */
function chosen() {
  const data = new FormData(form);
  const upload = data.get('upload');
  const picked = upload instanceof File && upload.size > 0 ? upload : undefined;
  const chrome = {};
  if (data.get('ribbon') !== 'full') chrome.ribbon = data.get('ribbon');
  for (const part of ['header', 'tabBar', 'fileMenu', 'statusBar'])
    if (!data.has(part)) chrome[part] = false;
  return {
    way: data.get('way'),
    file: picked ?? (data.get('file') || undefined),
    picked,
    mode: data.get('mode'),
    chrome,
    author: { name: String(data.get('author') || 'Someone') },
    accent: data.has('themed') ? String(data.get('accent')) : undefined,
  };
}

/** The code a page would write for these choices. */
function codeFor(choice) {
  const file = choice.picked ? 'input.files[0]' : choice.file && `'${choice.file}'`;
  const chromeText = JSON.stringify(choice.chrome).replaceAll('"', '').replaceAll(',', ', ');
  const theme = !choice.accent
    ? ''
    : choice.way === 'frame'
      ? '\n\n// The look: CSS variables do not reach into an iframe, so a frame keeps its own.'
      : `\n\n// The look: a CSS variable on the element around the editor.\napp.style.setProperty('--uo-theme-accent', '${choice.accent}');`;
  if (choice.way === 'element') {
    const attributes = [
      choice.file && !choice.picked ? `src="${choice.file}"` : undefined,
      choice.mode !== 'edit' ? `mode="${choice.mode}"` : undefined,
      choice.chrome.ribbon ? `ribbon="${choice.chrome.ribbon}"` : undefined,
      choice.chrome.header === false ? 'header="false"' : undefined,
      choice.chrome.tabBar === false ? 'tab-bar="false"' : undefined,
      choice.chrome.fileMenu === false ? 'file-menu="false"' : undefined,
      choice.chrome.statusBar === false ? 'status-bar="false"' : undefined,
      `author-name="${choice.author.name}"`,
      'storage="memory"',
    ].filter(Boolean);
    return [
      '<script type="module" src="/vendor/usual-office/embed.js"></script>',
      '',
      `<usual-office-workbook\n  ${attributes.join('\n  ')}\n></usual-office-workbook>`,
      '',
      '<script type="module">',
      "  const element = document.querySelector('usual-office-workbook');",
      choice.picked
        ? '  element.file = input.files[0]; // what an attribute cannot hold'
        : undefined,
      "  element.addEventListener('ready', (e) => console.log(e.detail)); // { book, tab }",
      "  element.addEventListener('change', (e) => console.log(e.detail)); // { own, parts }",
      "  element.addEventListener('selection', (e) => console.log(e.detail));",
      '  // element.editor is the handle: export, run, commands, selection, focus',
      choice.accent
        ? `  element.style.setProperty('--uo-theme-accent', '${choice.accent}');`
        : undefined,
      '</script>',
    ]
      .filter((line) => line !== undefined)
      .join('\n');
  }
  const options = [
    file ? `  file: ${file},` : '  // no file: a blank document',
    "  storage: 'memory',",
    `  author: { name: '${choice.author.name}' },`,
    choice.mode !== 'edit' ? `  mode: '${choice.mode}',` : undefined,
    Object.keys(choice.chrome).length ? `  chrome: ${chromeText},` : undefined,
    '  onChange: (change) => console.log(change), // { own, parts }',
    '  onSelection: (selected) => console.log(selected),',
  ].filter(Boolean);
  return [
    '<script type="module" src="/vendor/usual-office/embed.js"></script>',
    '',
    `const editor = UsualOffice.${choice.way}(app, {`,
    ...options,
    '});',
    '',
    'const { book, tab } = await editor.ready;',
    "const blob = await editor.export('docx');",
    "await editor.run('home.bold');",
    choice.way === 'frame'
      ? '// In an iframe: only values that can be cloned cross, so no extensions.'
      : undefined,
  ]
    .filter((line) => line !== undefined)
    .join('\n')
    .concat(theme);
}

/** A line in the event log. */
function note(kind, what) {
  const item = document.createElement('li');
  const time = document.createElement('time');
  time.textContent = new Date().toLocaleTimeString([], { hour12: false });
  const label = document.createElement('span');
  label.className = `kind ${kind}`;
  label.textContent = kind;
  const text = document.createElement('span');
  text.className = 'what';
  text.textContent = typeof what === 'string' ? what : JSON.stringify(what);
  text.title = text.textContent;
  item.append(time, label, text);
  log.prepend(item);
}

function enable(on) {
  for (const button of handleButtons) button.disabled = !on;
  commands.disabled = !on;
}

/** Makes the editor the form describes, in place of the one shown. */
async function open() {
  current?.destroy();
  current = undefined;
  stage.replaceChildren();
  enable(false);
  commands.replaceChildren(new Option('commands()'));
  ran.textContent = '';
  const choice = chosen();
  code.textContent = codeFor(choice);
  status.textContent = 'Opening…';
  if (choice.accent && choice.way === 'frame')
    note('note', 'CSS variables do not reach into an iframe: the frame keeps its own look.');
  if (choice.accent) stage.style.setProperty('--uo-theme-accent', choice.accent);
  else stage.style.removeProperty('--uo-theme-accent');

  let editor;
  if (choice.way === 'element') {
    const element = document.createElement('usual-office-workbook');
    element.setAttribute('storage', 'memory');
    element.setAttribute('author-name', choice.author.name);
    if (choice.mode !== 'edit') element.setAttribute('mode', choice.mode);
    if (choice.chrome.ribbon) element.setAttribute('ribbon', choice.chrome.ribbon);
    if (choice.chrome.header === false) element.setAttribute('header', 'false');
    if (choice.chrome.tabBar === false) element.setAttribute('tab-bar', 'false');
    if (choice.chrome.fileMenu === false) element.setAttribute('file-menu', 'false');
    if (choice.chrome.statusBar === false) element.setAttribute('status-bar', 'false');
    if (choice.picked) element.file = choice.picked;
    else if (choice.file) element.setAttribute('src', choice.file);
    element.addEventListener('change', (event) => note('change', event.detail));
    element.addEventListener('selection', (event) => note('selection', event.detail ?? 'nothing'));
    const ready = new Promise((resolve, reject) => {
      element.addEventListener('ready', (event) => resolve(event.detail), { once: true });
      element.addEventListener('error', (event) => reject(event.detail), { once: true });
    });
    stage.append(element);
    editor = { element, ready, handle: () => element.editor, destroy: () => element.remove() };
  } else {
    const options = {
      storage: 'memory',
      author: choice.author,
      mode: choice.mode,
      chrome: choice.chrome,
      onChange: (change) => note('change', change),
      onSelection: (selected) => note('selection', selected ?? 'nothing'),
    };
    if (choice.file) options.file = choice.picked ? await choice.picked.arrayBuffer() : choice.file;
    if (choice.picked) options.name = choice.picked.name;
    const host = document.createElement('div');
    stage.append(host);
    const handle = UsualOffice[choice.way](host, options);
    editor = { ready: handle.ready, handle: () => handle, destroy: () => handle.destroy() };
  }
  current = editor;
  // For trying the handle from the console: `await playground.handle().commands()`.
  window.playground = editor;

  try {
    const opened = await editor.ready;
    if (current !== editor) return;
    note('ready', opened);
    status.textContent = `Open: book ${opened.book.slice(0, 8)}…, tab ${opened.tab}`;
    enable(true);
    await listCommands();
  } catch (error) {
    if (current !== editor) return;
    note('error', String(error?.message ?? error));
    status.textContent = 'Could not open it';
  }
}

/** Fills the commands list from `commands()`, grouped by ribbon tab. */
async function listCommands() {
  const handle = current?.handle();
  if (!handle) return;
  const list = await handle.commands();
  const groups = new Map();
  for (const command of list) {
    const group = command.extension ?? command.tab ?? 'Keyboard and other';
    if (!groups.has(group)) groups.set(group, []);
    groups.get(group).push(command);
  }
  const options = [new Option(`commands(): ${list.length}`, '')];
  for (const [group, items] of groups) {
    const optgroup = document.createElement('optgroup');
    optgroup.label = group;
    for (const command of items) {
      const keys = command.keys.length ? `  (${command.keys.join(', ')})` : '';
      const option = new Option(`${command.id}${keys}`, command.id);
      option.disabled = command.disabled;
      optgroup.append(option);
    }
    options.push(optgroup);
  }
  commands.replaceChildren(...options);
  const bold = list.find((command) => command.id === 'home.bold');
  if (bold) commands.value = bold.id;
}

form.addEventListener('submit', (event) => {
  event.preventDefault();
  void open();
});
// Choosing a file in the list takes the place of one picked from the disk.
form.elements.file.addEventListener('change', () => (form.elements.upload.value = ''));
// The code follows the form as it changes, before Open.
form.addEventListener('input', () => (code.textContent = codeFor(chosen())));

for (const button of document.querySelectorAll('[data-export]'))
  button.addEventListener('click', async () => {
    const format = button.dataset.export;
    try {
      const blob = await current.handle().export(format);
      note('export', `${format}: ${blob.size} bytes, ${blob.type || 'no type'}`);
      const link = document.createElement('a');
      link.href = URL.createObjectURL(blob);
      link.download = `workbook.${format}`;
      link.click();
      URL.revokeObjectURL(link.href);
    } catch (error) {
      note('error', `export('${format}'): ${error.message}`);
    }
  });

document.getElementById('selection').addEventListener('click', async () => {
  note('selection()', (await current.handle().selection()) ?? 'nothing');
});
document.getElementById('focus').addEventListener('click', () => current.handle().focus());
document.getElementById('run').addEventListener('click', async () => {
  const command = commands.value;
  if (!command) return;
  const done = await current.handle().run(command);
  ran.textContent = done ? `ran ${command}` : `${command}: nothing to run`;
  await listCommands();
  commands.value = command;
});
document.getElementById('clear').addEventListener('click', () => log.replaceChildren());

void open();
