// One workbook's editor with a host's keymap and an extension with keys, for the browser test
// of shortcuts as commands (apps/web/e2e/keymap.spec.ts): `?book=<book>&keymap=<JSON>`, the
// keymap as `WorkbookEditor`'s `keymap`. What the extension's commands do is written into
// `#calls`, and the editor's handle is `window.keymapEditor`.
import { StrictMode, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';

import {
  type Address,
  defineExtension,
  type KeyBinding,
  WorkbookEditor,
  type WorkbookEditorHandle,
} from '@usual-office/editor';
import '@usual-office/editor/fonts.css';
import '@usual-office/editor/style.css';
import { Opened } from './session.tsx';

const params = new URLSearchParams(window.location.search);
const keymap = JSON.parse(params.get('keymap') ?? '[]') as KeyBinding[];

declare global {
  interface Window {
    keymapEditor?: WorkbookEditorHandle | null;
  }
}

function Host() {
  const [tab, setTab] = useState<Omit<Address, 'book'>>();
  const [calls, setCalls] = useState<string[]>([]);
  const editor = useRef<WorkbookEditorHandle>(null);
  const [extensions] = useState(() => {
    const call = (what: string) => setCalls((done) => [...done, what]);
    return [
      defineExtension({
        name: 'acme.stamp',
        commands: {
          'acme.stamp': { label: 'Stamp', run: (context) => call(`stamp ${context.kind ?? ''}`) },
          'acme.canvasOnly': {
            label: 'Canvas Tool',
            run: (context) => call(`canvas tool ${context.kind ?? ''}`),
          },
        },
        keys: [{ keys: 'Mod+Alt+J', command: 'acme.stamp' }],
        ribbon: [
          { tab: 'insert', group: 'Acme', items: [{ label: 'Stamp', command: 'acme.stamp' }] },
          {
            tab: 'Acme',
            group: 'Tools',
            kinds: ['canvas'],
            items: [{ label: 'Canvas Tool', command: 'acme.canvasOnly' }],
          },
        ],
      }),
    ];
  });
  return (
    <>
      <output id="calls" aria-label="Host calls">
        {calls.join('\n')}
      </output>
      <div className="embed-editor">
        <Opened book={params.get('book') ?? ''}>
          {(session) => (
            <WorkbookEditor
              ref={(handle) => {
                editor.current = handle;
                window.keymapEditor = handle;
              }}
              session={session}
              tab={tab}
              keymap={keymap}
              extensions={extensions}
              onTabChange={({ book: _book, ...address }) => setTab(address)}
            />
          )}
        </Opened>
      </div>
    </>
  );
}

const root = document.getElementById('root');
if (!root) throw new Error('The harness has no #root.');
createRoot(root).render(
  <StrictMode>
    <Host />
  </StrictMode>,
);
