// The page drives the editor and adds to it. Its toolbar runs the editor's commands
// (`editor.run`), and an extension (a plain object: `defineExtension` in `@usual-office/editor`
// only checks one) adds commands with a ribbon group and tab, a context menu item and keys. The
// page's `keymap` moves a built-in shortcut. See contracts/extensions.md.

const status = document.getElementById('status');
const selected = document.getElementById('selected');
const changes = document.getElementById('changes');
const commandList = document.getElementById('commands');

const SIGNATURE = '— Ada Lovelace, Analytical Engines Ltd.';

const snippets = {
  name: 'acme.snippets',
  commands: {
    'acme.snippets.signature': {
      label: 'Sign it',
      run: (context) => {
        if (!context.insertText(SIGNATURE))
          context.toast('Only a document you may edit takes text.');
      },
      // Offered only where text can be typed.
      enabled: (context) => context.kind === 'doc' && context.mode !== 'view',
    },
    'acme.snippets.today': (context) => {
      const today = new Date().toLocaleDateString(undefined, { dateStyle: 'long' });
      if (!context.insertText(today)) context.toast('Only a document you may edit takes text.');
    },
    'acme.snippets.count': (context) => {
      const words = (context.selection()?.text ?? '').split(/\s+/).filter(Boolean).length;
      context.toast(`${words} word${words === 1 ? '' : 's'} selected`);
    },
  },
  ribbon: [
    {
      tab: 'insert',
      group: 'Snippets',
      items: [
        { label: 'Sign it', command: 'acme.snippets.signature' },
        { label: "Today's date", command: 'acme.snippets.today' },
      ],
    },
    {
      tab: 'Acme',
      group: 'Tools',
      items: [{ label: 'Count selected words', command: 'acme.snippets.count' }],
    },
  ],
  contextMenu: [{ when: 'docs.text', command: 'acme.snippets.signature' }],
  keys: [{ keys: 'Mod+Alt+S', command: 'acme.snippets.signature' }],
  on: {
    selection: (selection) => {
      selected.textContent = JSON.stringify(selection ?? null, null, 2);
    },
  },
};

const editor = UsualOffice.mount(document.getElementById('app'), {
  file: '/files/4-invoice.docx',
  author: { id: 'ada', name: 'Ada Lovelace' },
  extensions: [snippets],
  keymap: [{ keys: 'Mod+Shift+B', command: 'home.bold' }],
  onChange: (change) => {
    changes.textContent = `${new Date().toLocaleTimeString()}: ${JSON.stringify(change)}`;
  },
});

/** The commands this page names, with their keys now. */
async function showCommands() {
  const all = await editor.commands();
  const named = ['home.bold', 'home.italic', 'home.underline', ...Object.keys(snippets.commands)];
  commandList.textContent = all
    .filter((command) => named.includes(command.id))
    .map((command) => `${command.id}${command.keys.length ? `  ${command.keys.join(', ')}` : ''}`)
    .join('\n');
}

const { book } = await editor.ready;
status.textContent = `Open: ${book.slice(0, 8)}…`;
await showCommands();

for (const button of document.querySelectorAll('[data-run]'))
  button.addEventListener('click', async () => {
    const command = button.dataset.run;
    const done = await editor.run(command);
    status.textContent = done ? `Ran ${command}` : `${command}: nothing to run here`;
    editor.focus();
  });

document.getElementById('word').addEventListener('click', async () => {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(await editor.export('docx'));
  link.download = 'invoice.docx';
  link.click();
  URL.revokeObjectURL(link.href);
});

window.editor = editor;
