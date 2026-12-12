// Other people in the workbook, as the host's `PresenceChannel` tells of them (docs/vision.md,
// layer 4, "Presence is drawn by the core"): who they are, the tab they show and what they have
// selected there. Each editor keeps its own (`peersOf`), and each kind of tab draws the peers on
// the tab it shows; nothing of it is the document's, its selection or its undo.

import type { Author } from '@usual-office/core/book';
import { useMemo, useSyncExternalStore } from 'react';

import { type EditorInstance, instanceOf, useEditorInstance } from '../host.tsx';
import type { Selected, TextPlace } from '../selection.ts';

/** What an editor publishes of itself (contracts/presence.schema.json): who it is, the tab it
 * shows, and what is selected there. Members that are undefined are left out of the JSON. */
export type PresenceState = {
  author: Author;
  tab: string | undefined;
  selection: Selected | undefined;
};

/** Someone else in the workbook. */
export type Peer = {
  author: { id: string; name: string };
  /** Their colour: a `--uo-presence-*` property, the same for them in every editor. */
  color: string;
  /** The tab they show; none when they show no tab. */
  tab: string | undefined;
  /** What they have selected there. */
  selection: Selected | undefined;
};

/** A peer with a selection of one kind. */
export type PeerOf<K extends Selected['kind']> = Peer & {
  tab: string;
  selection: Extract<Selected, { kind: K }>;
};

/** How many colours people are told apart by (`--uo-presence-1` to `-8`, ui/presence.css). */
export const PEER_COLORS = 8;

/** Which of the colours an author has, from 1: the same for an ID wherever it is drawn. */
export function peerColorIndex(id: string): number {
  // FNV-1a: IDs that differ in one character still spread over the colours.
  let hash = 0x811c9dc5;
  for (let i = 0; i < id.length; i++) {
    hash ^= id.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return (hash % PEER_COLORS) + 1;
}

/** An author's colour, as a CSS value a host may override (`--uo-presence-N`). */
export function peerColor(id: string): string {
  return `var(--uo-presence-${peerColorIndex(id)})`;
}

/** A name's initials: its first and last words' first letters. */
export function initialsOf(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  const letters = words.length > 1 ? [words[0], words.at(-1)] : [words[0]];
  return letters.map((w) => [...(w ?? '')][0]?.toLocaleUpperCase() ?? '').join('') || '?';
}

const isString = (v: unknown): v is string => typeof v === 'string';
const isStrings = (v: unknown): v is string[] => Array.isArray(v) && v.every(isString);
const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

function placeOf(v: unknown): TextPlace | undefined {
  if (!isRecord(v) || !isString(v['paragraph'])) return undefined;
  const at = v['at'];
  if (typeof at !== 'number' || !Number.isInteger(at) || at < 0) return undefined;
  return { paragraph: v['paragraph'], at };
}

/** A value that may be missing: `null` (as JSON carries none) is none. */
const optional = (v: unknown) => (v === undefined || v === null ? undefined : v);

/** A selection as another copy sent it, if it is one: what a peer gives is not trusted. */
export function parseSelected(value: unknown): Selected | undefined {
  if (!isRecord(value) || !isString(value['tab'])) return undefined;
  const tab = value['tab'];
  switch (value['kind']) {
    case 'doc': {
      const anchor = placeOf(value['anchor']);
      const focus = placeOf(value['focus']);
      if (!anchor || !focus) return undefined;
      const text = isString(value['text']) ? value['text'] : '';
      return { kind: 'doc', tab, anchor, focus, text };
    }
    case 'sheet': {
      const { sheet, active, ranges } = value;
      if (!isString(sheet) || !isString(active) || !isStrings(ranges)) return undefined;
      return { kind: 'sheet', tab, sheet, active, ranges: [...ranges] };
    }
    case 'canvas': {
      const page = optional(value['page']);
      const frames = value['frames'] ?? [];
      const elements = value['elements'] ?? [];
      if ((page !== undefined && !isString(page)) || !isStrings(frames) || !isStrings(elements))
        return undefined;
      return { kind: 'canvas', tab, page, frames: [...frames], elements: [...elements] };
    }
    case 'slides': {
      const slide = optional(value['slide']);
      const objects = value['objects'] ?? [];
      if ((slide !== undefined && !isString(slide)) || !isStrings(objects)) return undefined;
      return { kind: 'slides', tab, slide, objects: [...objects] };
    }
    default:
      return undefined;
  }
}

/**
 * Everyone else, from what the channel gives: each author once (the last said), not `self`,
 * and nothing a copy sent that is not presence. A selection names the tab it is in.
 */
export function parsePeers(presences: readonly unknown[], self?: string): Peer[] {
  const peers = new Map<string, Peer>();
  for (const presence of presences) {
    if (!isRecord(presence) || !isRecord(presence['author'])) continue;
    const { id, name } = presence['author'];
    if (!isString(id) || id === '' || id === self) continue;
    const selection = parseSelected(presence['selection']);
    const tab = isString(presence['tab']) ? presence['tab'] : selection?.tab;
    peers.delete(id);
    peers.set(id, {
      author: { id, name: isString(name) && name.trim() ? name.trim() : 'Someone' },
      color: peerColor(id),
      tab,
      selection: selection?.tab === tab ? selection : undefined,
    });
  }
  return [...peers.values()];
}

/** The peers on `tab` with a selection of `kind`. */
export function peersOn<K extends Selected['kind']>(
  peers: readonly Peer[],
  kind: K,
  tab: string | undefined,
): PeerOf<K>[] {
  if (tab === undefined) return [];
  return peers.filter(
    (p): p is PeerOf<K> => p.tab === tab && p.selection?.kind === kind && p.selection.tab === tab,
  );
}

class Store<T> {
  #value: T;
  readonly #listeners = new Set<() => void>();

  constructor(value: T) {
    this.#value = value;
  }

  readonly get = (): T => this.#value;

  readonly subscribe = (listener: () => void) => {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  };

  set(next: T) {
    if (Object.is(next, this.#value)) return;
    this.#value = next;
    for (const listener of this.#listeners) listener();
  }
}

const NO_PEERS: readonly Peer[] = [];

class PeersStore extends Store<readonly Peer[]> {}
class ShownTabStore extends Store<string | undefined> {}

/** The editor's peers, as its host's channel last told. */
export function peersOf(editor: Pick<EditorInstance, 'instances'>): PeersStore {
  return instanceOf(editor, PeersStore, () => new PeersStore(NO_PEERS));
}

/** The tab the editor shows, for the presence it sends. */
export function shownTabOf(editor: Pick<EditorInstance, 'instances'>): ShownTabStore {
  return instanceOf(editor, ShownTabStore, () => new ShownTabStore(undefined));
}

/** Everyone else in this editor's workbook. */
export function usePeers(): readonly Peer[] {
  const store = peersOf(useEditorInstance());
  return useSyncExternalStore(store.subscribe, store.get);
}

/** The peers on `tab` with a selection of `kind`, in this editor. */
export function usePeersOn<K extends Selected['kind']>(
  kind: K,
  tab: string | undefined,
): PeerOf<K>[] {
  const peers = usePeers();
  return useMemo(() => peersOn(peers, kind, tab), [peers, kind, tab]);
}
