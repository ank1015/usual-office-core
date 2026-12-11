// An editor's presence over its host's channel: what it sends of itself (the session's author,
// the tab shown, the selection) and what it keeps of everyone else (`peersOf`). Loaded only by
// an editor given a channel.

import type { Author } from '@usual-office/core/book';
import { author as sessionAuthor, type PresenceChannel } from '@usual-office/session';

import type { EditorInstance } from '../host.tsx';
import { selectionOf } from '../selection.ts';
import { parsePeers, peersOf, shownTabOf } from './presence.ts';

/** At most one presence sent in this many ms: a caret moved by a held key sends a few. */
export const PRESENCE_INTERVAL = 50;

/** Follows `channel` for `editor` until the answer is called. */
export function connectPresence(
  channel: PresenceChannel,
  editor: Pick<EditorInstance, 'instances'>,
  author: () => Author = sessionAuthor,
): () => void {
  const selection = selectionOf(editor);
  const shown = shownTabOf(editor);
  const peers = peersOf(editor);
  const self = author();
  let last = -Infinity;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let sent = '';

  function send() {
    timer = undefined;
    last = performance.now();
    const selected = selection.get();
    const tab = shown.get() ?? selected?.tab;
    const state = {
      author: author(),
      tab,
      selection: selected?.tab === tab ? selected : undefined,
    };
    // The same again (a selection set to what it was) is not sent.
    const key = JSON.stringify(state);
    if (key === sent) return;
    sent = key;
    channel.publish(state);
  }
  function changed() {
    if (timer !== undefined) return;
    const wait = last + PRESENCE_INTERVAL - performance.now();
    if (wait <= 0) send();
    else timer = setTimeout(send, wait);
  }

  const stops = [
    selection.subscribe(changed),
    shown.subscribe(changed),
    channel.subscribe((presences) => peers.set(parsePeers(presences, self.id))),
  ];
  send();
  return () => {
    for (const stop of stops) stop();
    if (timer !== undefined) clearTimeout(timer);
    // Gone from every tab: the others take its marks away.
    channel.publish({ author: author(), tab: undefined, selection: undefined });
    peers.set([]);
  };
}
