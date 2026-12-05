// Live presence in the editor, for a file on a server (`sync/presence.ts`, `sync/peers.ts`):
// where this tab is, told as it changes, and the others as the grid and the tabs draw them. A
// file only in this browser has nobody else: there is no link, and nothing is drawn or sent.

import type { AgentBrand } from '@usual-office/core/protocol';
import type { Author } from '@usual-office/core';
import { createContext, useContext, useEffect, useSyncExternalStore } from 'react';

import type { Present } from '../../sync/peers.ts';
import type { Where } from '../../sync/presence.ts';
import type { PresenceLink } from '../../sync/session.ts';
import type { Editor } from '../editor.tsx';
import { BRANDS } from '../history/AuthorBadge.tsx';
import { colorOf, shortNameOf } from '../history/people.ts';

export const PresenceContext = createContext<PresenceLink | undefined>(undefined);

export function usePresenceLink(): PresenceLink | undefined {
  return useContext(PresenceContext);
}

const NOBODY: Present[] = [];
const NEVER = () => () => undefined;

/** Everyone else with the file open, as drawn now. */
export function usePeers(): Present[] {
  const link = usePresenceLink();
  return useSyncExternalStore(
    link?.peers.subscribe ?? NEVER,
    link?.peers.snapshot ?? (() => NOBODY),
  );
}

/** Tells the others where this tab is: its sheet and selection, and when it is away. */
export function useReportPresence(
  link: PresenceLink | undefined,
  editor: Editor,
  element?: string | undefined,
  text?: Where['text'],
): void {
  const { sheet, selection } = editor;
  // Its JSON, so that a selection read again the same is not sent again.
  const textKey = text === undefined ? undefined : JSON.stringify(text);
  useEffect(() => {
    link?.here.where({
      sheet,
      ranges: [...selection.prior, selection.last],
      active: selection.active,
      // On a page, the element selected in Edit mode (decision 0022).
      ...(element === undefined ? {} : { element }),
      // In a document, the selection in its text (decision 0029).
      ...(textKey === undefined ? {} : { text: JSON.parse(textKey) as Where['text'] }),
    });
  }, [link, sheet, selection, element, textKey]);
  useEffect(() => {
    if (link === undefined) return;
    const { here } = link;
    const visibility = () => here.hidden(document.visibilityState === 'hidden');
    const activity = () => here.activity();
    visibility();
    document.addEventListener('visibilitychange', visibility);
    const events = ['keydown', 'pointerdown', 'wheel'] as const;
    for (const type of events) window.addEventListener(type, activity, { passive: true });
    return () => {
      document.removeEventListener('visibilitychange', visibility);
      for (const type of events) window.removeEventListener(type, activity);
    };
  }, [link]);
}

/**
 * The name shown by someone's marks: short, as a tag has room for. An agent's as Show Changes
 * shows it ("Claude"); an account's, its address's name ("sam" of sam@example.com).
 */
export function shortName(author: Author): string {
  const name = shortNameOf(author).trim();
  return /^\S+@\S+$/.test(name) ? name.slice(0, name.indexOf('@')) : name;
}

/** Someone's colour, the same as everywhere: Claude's or ChatGPT's own for them. */
export function peerColor(author: Author, brand?: AgentBrand | undefined): string {
  return brand === undefined ? colorOf(author) : BRANDS[brand].color;
}

/** Whether things should glide and flash, or only appear. */
export function reducedMotion(): boolean {
  return globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;
}
