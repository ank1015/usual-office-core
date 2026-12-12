import type { Presence, PresenceChannel } from '@usual-office/session';
import { describe, expect, it, vi } from 'vitest';

import { parseRangeA1, peerRanges, rangeA1 } from '../sheet/peerAreas.ts';
import { publishSelection, selectionOf, type Selected } from '../selection.ts';
import { connectPresence, PRESENCE_INTERVAL } from './connect.ts';
import {
  initialsOf,
  parsePeers,
  parseSelected,
  PEER_COLORS,
  peerColor,
  peerColorIndex,
  peersOf,
  peersOn,
  shownTabOf,
} from './presence.ts';

const ada = { id: 'u-ada', kind: 'person', name: 'Ada Lovelace' } as const;
const doc: Selected = {
  kind: 'doc',
  tab: 'd1',
  anchor: { paragraph: 'p1', at: 0 },
  focus: { paragraph: 'p1', at: 4 },
  text: 'Kept',
};

describe('a colour from an author', () => {
  it('is the same for an ID every time, and one of the colours', () => {
    for (const id of ['a', 'u-ada', 'device', crypto.randomUUID()]) {
      const index = peerColorIndex(id);
      expect(index).toBe(peerColorIndex(id));
      expect(index).toBeGreaterThanOrEqual(1);
      expect(index).toBeLessThanOrEqual(PEER_COLORS);
      expect(peerColor(id)).toBe(`var(--uo-presence-${index})`);
    }
  });

  it('spreads IDs over the colours', () => {
    const used = new Set(Array.from({ length: 64 }, (_, i) => peerColorIndex(`user-${i}`)));
    expect(used.size).toBe(PEER_COLORS);
  });

  it('gives initials of the first and last names', () => {
    expect(initialsOf('Ada Lovelace')).toBe('AL');
    expect(initialsOf('  grace  brewster murray hopper ')).toBe('GH');
    expect(initialsOf('Ünal')).toBe('Ü');
    expect(initialsOf('')).toBe('?');
  });
});

describe('a selection from a peer', () => {
  it('is kept when it is one of the kinds', () => {
    expect(parseSelected(doc)).toEqual(doc);
    const sheet = { kind: 'sheet', tab: 't', sheet: 's1', active: 'B2', ranges: ['A1:C3', 'B2'] };
    expect(parseSelected(sheet)).toEqual(sheet);
    expect(
      parseSelected({ kind: 'canvas', tab: 't', page: 'p', frames: ['f'], elements: [] }),
    ).toEqual({ kind: 'canvas', tab: 't', page: 'p', frames: ['f'], elements: [] });
    expect(parseSelected({ kind: 'slides', tab: 't', slide: null, objects: ['o'] })).toEqual({
      kind: 'slides',
      tab: 't',
      slide: undefined,
      objects: ['o'],
    });
  });

  it('is none when it is not', () => {
    expect(parseSelected(undefined)).toBeUndefined();
    expect(parseSelected({ ...doc, tab: 3 })).toBeUndefined();
    expect(parseSelected({ ...doc, kind: 'video' })).toBeUndefined();
    expect(parseSelected({ ...doc, anchor: { paragraph: 'p1', at: -1 } })).toBeUndefined();
    expect(parseSelected({ kind: 'sheet', tab: 't', sheet: 's', active: 'A1', ranges: [1] })).toBe(
      undefined,
    );
    expect(parseSelected({ kind: 'slides', tab: 't', objects: 'o' })).toBeUndefined();
  });
});

describe('peers from what the channel gives', () => {
  it('are everyone else, each once, in their colour', () => {
    const peers = parsePeers(
      [
        { author: ada, tab: 'd1', selection: doc },
        { author: { id: 'me', kind: 'person', name: 'Me' }, tab: 'd1' },
        { author: { id: 'u-bob', kind: 'person' }, tab: 'd2' },
        { author: ada, tab: 'd2', selection: { ...doc, tab: 'd2' } },
        { tab: 'd1' },
        'nonsense',
      ],
      'me',
    );
    expect(peers).toEqual([
      {
        author: { id: 'u-bob', name: 'Someone' },
        color: peerColor('u-bob'),
        tab: 'd2',
        selection: undefined,
      },
      {
        author: { id: 'u-ada', name: 'Ada Lovelace' },
        color: peerColor('u-ada'),
        tab: 'd2',
        selection: { ...doc, tab: 'd2' },
      },
    ]);
  });

  it('drop a selection that is not on the tab they show', () => {
    const [peer] = parsePeers([{ author: ada, tab: 'other', selection: doc }]);
    expect(peer?.tab).toBe('other');
    expect(peer?.selection).toBeUndefined();
  });

  it('are drawn only on their tab, for their kind', () => {
    const peers = parsePeers([
      { author: ada, tab: 'd1', selection: doc },
      {
        author: { id: 'u-bob', kind: 'person', name: 'Bob' },
        tab: 'd2',
        selection: { ...doc, tab: 'd2' },
      },
      { author: { id: 'u-cy', kind: 'person', name: 'Cy' }, tab: 'd1' },
    ]);
    expect(peersOn(peers, 'doc', 'd1').map((p) => p.author.name)).toEqual(['Ada Lovelace']);
    expect(peersOn(peers, 'sheet', 'd1')).toEqual([]);
    expect(peersOn(peers, 'doc', undefined)).toEqual([]);
  });
});

describe("a sheet's ranges", () => {
  it('are written and read in A1 notation', () => {
    expect(rangeA1({ startRow: 2, startCol: 1, endRow: 2, endCol: 1 })).toBe('B3');
    expect(rangeA1({ startRow: 0, startCol: 0, endRow: 3, endCol: 2 })).toBe('A1:C4');
    expect(parseRangeA1('C4:A1')).toEqual({ startRow: 0, startCol: 0, endRow: 3, endCol: 2 });
    expect(parseRangeA1('B3')).toEqual({ startRow: 2, startCol: 1, endRow: 2, endCol: 1 });
    expect(parseRangeA1('nope')).toBeUndefined();
    expect(parseRangeA1('A1:B2:C3')).toBeUndefined();
    expect(peerRanges(['A1:B2', 'x', 'D4'])).toHaveLength(2);
  });
});

/** A channel that keeps what is published and lets the test say who else is there. */
function testChannel() {
  const published: Presence[] = [];
  let listener: ((peers: Presence[]) => void) | undefined;
  const channel: PresenceChannel = {
    publish: (state) => published.push(JSON.parse(JSON.stringify(state)) as Presence),
    subscribe(fn) {
      listener = fn;
      return () => {
        listener = undefined;
      };
    },
  };
  // The session's side of the channel: its author, and its `on('presence')`.
  const session = {
    author: ada,
    presence: {
      set: (state: Record<string, unknown>) => channel.publish({ ...state, author: ada }),
      peers: () => [],
    },
    on: (_event: 'presence', fn: (peers: Presence[]) => void) => channel.subscribe(fn),
  } as unknown as Parameters<typeof connectPresence>[0];
  return { session, published, tell: (peers: Presence[]) => listener?.(peers) };
}

describe("an editor's presence", () => {
  it('publishes its author, tab and selection, and keeps its peers', () => {
    vi.useFakeTimers();
    try {
      const editor = { instances: new Map<object, unknown>() };
      const { session, published, tell } = testChannel();
      shownTabOf(editor).set('d1');
      const stop = connectPresence(session, editor);
      expect(published.at(-1)).toEqual({ author: ada, tab: 'd1' });

      publishSelection(editor, doc);
      vi.advanceTimersByTime(PRESENCE_INTERVAL);
      expect(published.at(-1)).toEqual({ author: ada, tab: 'd1', selection: doc });
      // Moves within the interval are sent once, the last.
      const count = published.length;
      publishSelection(editor, { ...doc, focus: { paragraph: 'p1', at: 1 } });
      publishSelection(editor, { ...doc, focus: { paragraph: 'p1', at: 2 } });
      expect(published.length).toBe(count);
      vi.advanceTimersByTime(PRESENCE_INTERVAL);
      expect(published.length).toBe(count + 1);
      expect(published.at(-1)?.['selection']).toMatchObject({ focus: { at: 2 } });

      tell([{ author: ada }, { author: { id: 'u-bob', kind: 'person', name: 'Bob' }, tab: 'd1' }]);
      expect(
        peersOf(editor)
          .get()
          .map((p) => p.author.name),
      ).toEqual(['Bob']);

      stop();
      expect(published.at(-1)).toEqual({ author: ada });
      expect(peersOf(editor).get()).toEqual([]);
      expect(selectionOf(editor).get()).toEqual({ ...doc, focus: { paragraph: 'p1', at: 2 } });
    } finally {
      vi.useRealTimers();
    }
  });
});
