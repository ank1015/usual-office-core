// One workbook's editor with a presence channel in the page, for the browser test of presence
// (apps/web/e2e/presence.spec.ts): `?book=<book>`. What the editor publishes is kept in
// `window.published` (and shown in `#published`); `window.setPeers([...])` tells the editor of
// others; `window.selections` keeps what the handle's `on('selection')` told, and
// `window.editorSelection()` asks its `selection()`.
import { StrictMode, useState } from 'react';
import { createRoot } from 'react-dom/client';

import { configure, type Presence, type PresenceChannel } from '@usual-office/session';
import { indexedDbBackend } from '@usual-office/session/indexeddb';

import {
  currentAuthor,
  revokeImageUrls,
  type Selected,
  WorkbookEditor,
  type Address,
  type WorkbookEditorHandle,
} from '../index.ts';
import '../fonts.css';
import '../styles.css';

configure({
  backend: indexedDbBackend({ name: 'usual-office-documents' }),
  authorName: currentAuthor,
  assetsReleased: (live) => void revokeImageUrls(live),
});

declare global {
  interface Window {
    published: Presence[];
    setPeers: (peers: Presence[]) => void;
    selections: (Selected | null)[];
    editorSelection: () => Selected | undefined;
  }
}

const params = new URLSearchParams(window.location.search);
const output = () => document.getElementById('published');

// The page's channel: what the editor publishes is kept, and others are who the test says.
const listeners = new Set<(peers: Presence[]) => void>();
let peers: Presence[] = [];
window.published = [];
window.selections = [];
window.setPeers = (next) => {
  peers = next;
  for (const listener of listeners) listener(peers);
};
const channel: PresenceChannel = {
  publish(state) {
    // As a transport would carry it: plain data.
    const sent = JSON.parse(JSON.stringify(state)) as Presence;
    window.published.push(sent);
    const shown = output();
    if (shown) shown.textContent = JSON.stringify(sent);
  },
  subscribe(listener) {
    listeners.add(listener);
    listener(peers);
    return () => {
      listeners.delete(listener);
    };
  },
};

let following: (() => void) | undefined;
function held(handle: WorkbookEditorHandle | null) {
  following?.();
  following = undefined;
  if (!handle) return;
  window.editorSelection = () => handle.selection();
  following = handle.on('selection', (selected) => {
    window.selections.push(selected ? (JSON.parse(JSON.stringify(selected)) as Selected) : null);
  });
}

function Host() {
  const [tab, setTab] = useState<Omit<Address, 'book'>>();
  return (
    <>
      <output id="published" aria-label="Published presence" />
      <div className="presence-editor">
        <WorkbookEditor
          ref={held}
          book={params.get('book') ?? ''}
          tab={tab}
          presence={channel}
          onTabChange={({ book: _book, ...address }) => setTab(address)}
        />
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
