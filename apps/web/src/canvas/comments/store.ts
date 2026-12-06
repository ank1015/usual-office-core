// What the comment parts share in a session's editor: the open thread, whether pins show
// (Shift+C, CANVAS-COMMENT-009), and the pane's filter, which decides the resolved pins.

import { useSyncExternalStore } from 'react';

import type { CanvasSession } from '../session.ts';
import type { CommentFilter } from './logic.ts';

export type CommentState = {
  /** The thread open beside its pin. */
  open: string | undefined;
  /** Pins hidden by Shift+C; an open thread stays. */
  hidden: boolean;
  filter: CommentFilter;
};

const INITIAL: CommentState = { open: undefined, hidden: false, filter: 'all' };

type Store = { state: CommentState; listeners: Set<() => void> };
const stores = new WeakMap<CanvasSession, Store>();

function storeOf(session: CanvasSession): Store {
  let store = stores.get(session);
  if (!store) stores.set(session, (store = { state: INITIAL, listeners: new Set() }));
  return store;
}

export function commentState(session: CanvasSession): CommentState {
  return storeOf(session).state;
}

export function setCommentState(session: CanvasSession, patch: Partial<CommentState>) {
  const store = storeOf(session);
  store.state = { ...store.state, ...patch };
  for (const listener of store.listeners) listener();
}

export function useCommentState(session: CanvasSession): CommentState {
  const store = storeOf(session);
  return useSyncExternalStore(
    (listener) => {
      store.listeners.add(listener);
      return () => store.listeners.delete(listener);
    },
    () => store.state,
  );
}
