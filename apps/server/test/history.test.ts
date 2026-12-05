// A file's history (GET /api/files/:id/history, packages/core/src/history.ts): what each change
// its room placed did, who made it and when, newest first, by pages, for a sheet or a range.

import type { Envelope, Op } from '@usual-office/core';
import type { HistoryEntry, HistoryPage } from '@usual-office/core/history';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';

import { change, Device, SHEET, setCell, upload, workbookFile } from './rooms.ts';
import { post, type Server, sessionOf, signIn, startServer } from './worker.ts';

let server: Server;
let sam: string;
let samId: string;
beforeAll(async () => {
  server = await startServer();
});
afterAll(() => server.dispose());
beforeEach(async () => {
  await server.reset();
  sam = await signIn(server, 'sam@example.com');
  const me = (await (await server.fetch('/api/me', { headers: { Cookie: sam } })).json()) as {
    account: { id: string };
  };
  samId = me.account.id;
});

function history(file: string, query = '', cookie: string | null = sam) {
  return server.fetch(
    `/api/files/${file}/history${query}`,
    cookie === null ? {} : { headers: { Cookie: cookie } },
  );
}

async function page(file: string, query = '', cookie = sam): Promise<HistoryPage> {
  const response = await history(file, query, cookie);
  if (response.status !== 200) throw new Error(`${response.status} ${await response.text()}`);
  return (await response.json()) as HistoryPage;
}

/** A file of Sam's and a device of Sam's on it, said hello. */
async function opened(...inputs: string[]) {
  const file = await upload(server, sam, workbookFile(...inputs));
  const device = await Device.open(server, file, sam);
  await device.hello(file);
  return { file, device, head: 0 };
}

/** Places changes through the device, one after another: the seq of the last. */
async function made(on: { device: Device; head: number }, ...changes: (Op[] | Envelope)[]) {
  for (const ops of changes) {
    const envelope = Array.isArray(ops) ? on.device.envelope(ops) : ops;
    on.device.submit(envelope, on.head);
    const answer = await on.device.answer();
    if (answer.type !== 'ack') throw new Error(JSON.stringify(answer));
    on.head = answer.seq;
  }
  return on.head;
}

const r = (startRow: number, startCol: number, endRow: number, endCol: number) => ({
  startRow,
  startCol,
  endRow,
  endCol,
});

describe('what each change did', () => {
  test('typing, merging and inserting rows, newest first, credited to who made them', async () => {
    const room = await opened('Start');
    await made(
      room,
      [setCell(1, 1, 'This is Cell B2')],
      [{ type: 'merge', sheet: SHEET, range: r(1, 1, 9, 10), how: 'all' }],
      [{ type: 'insertRows', sheet: SHEET, at: 4, count: 3 }],
      [setCell(0, 0, 'Again')],
    );
    const { head, entries, more } = await page(room.file);
    expect(head).toBe(4);
    expect(more).toBe(false);
    expect(entries.map((e) => e.seq)).toEqual([4, 3, 2, 1]);
    const author = { id: samId, name: 'sam@example.com' };
    expect(entries[3]).toEqual({
      seq: 1,
      id: expect.any(String),
      at: expect.any(Number),
      author,
      items: [
        {
          kind: 'cells',
          sheet: SHEET,
          sheetName: 'Sheet1',
          range: 'B2',
          count: 1,
          cells: [
            {
              address: 'B2',
              before: { input: '', display: '' },
              after: { input: 'This is Cell B2', display: 'This is Cell B2' },
            },
          ],
        },
      ],
    } satisfies HistoryEntry);
    expect(entries[2]?.items).toEqual([
      { kind: 'other', sheet: SHEET, sheetName: 'Sheet1', text: 'Merged Sheet1 B2:K10' },
    ]);
    expect(entries[1]?.items).toEqual([
      { kind: 'other', sheet: SHEET, sheetName: 'Sheet1', text: 'Inserted 3 rows at row 5' },
    ]);
    expect(entries[0]?.items[0]).toMatchObject({
      kind: 'cells',
      cells: [{ address: 'A1', before: { input: 'Start' }, after: { input: 'Again' } }],
    });
    expect(entries[0]?.author).toEqual(author);
    expect(entries.every((e) => e.undo === undefined && e.restore === undefined)).toBe(true);
  });

  test('a paste of many cells lists the first twenty and counts them all', async () => {
    const room = await opened();
    const ops: Op[] = [];
    for (let row = 0; row < 50; row++) {
      for (let col = 0; col < 40; col++) ops.push(setCell(row, col, `${row}:${col}`));
    }
    await made(room, ops);
    const [entry] = (await page(room.file)).entries;
    expect(entry?.items).toHaveLength(1);
    expect(entry?.items[0]).toMatchObject({ kind: 'cells', range: 'A1:AN50', count: 2000 });
    const item = entry?.items[0];
    expect(item?.kind === 'cells' ? item.cells : []).toHaveLength(20);
  });

  test('an undo and restoring a version are marked', async () => {
    const room = await opened('one');
    await made(room, [setCell(0, 0, 'two')]);
    const undo = room.device.envelope([
      {
        type: 'restore',
        sheets: [{ sheet: SHEET, parts: { cells: [{ row: 0, col: 0, input: 'one' }] } }],
      },
    ]);
    await made(room, { ...undo, undo: true });
    await made(room, [{ type: 'replaceWorkbook', file: workbookFile('old') }]);
    const { entries } = await page(room.file);
    expect(entries[0]).toMatchObject({
      restore: true,
      items: [{ kind: 'other', text: 'Restored a previous version' }],
    });
    expect(entries[0]?.undo).toBeUndefined();
    expect(entries[1]).toMatchObject({
      undo: true,
      items: [{ kind: 'cells', cells: [{ before: { input: 'two' }, after: { input: 'one' } }] }],
    });
    expect(entries[1]?.restore).toBeUndefined();
  });

  test("an agent's change is listed, credited to the agent", async () => {
    const room = await opened();
    const agent = { id: 'agent:claude', name: 'Claude for sam@example.com' };
    const placed = await (
      await server.room(room.file)
    ).applyAsAgent(
      {
        ...change([setCell(2, 2, '42')]),
        author: agent,
      },
      0,
    );
    expect(placed).toEqual({ placed: true, seq: 1 });
    const [entry] = (await page(room.file)).entries;
    expect(entry).toMatchObject({ seq: 1, author: agent, items: [{ kind: 'cells', range: 'C3' }] });
  });
});

describe('pages and filters', () => {
  test('by pages, newest first, each before the last one asked', async () => {
    const room = await opened();
    for (let i = 0; i < 5; i++) await made(room, [setCell(i, 0, `${i}`)]);
    const first = await page(room.file, '?limit=2');
    expect([first.head, first.entries.map((e) => e.seq), first.more]).toEqual([5, [5, 4], true]);
    const second = await page(room.file, '?limit=2&before=4');
    expect([second.entries.map((e) => e.seq), second.more]).toEqual([[3, 2], true]);
    const last = await page(room.file, '?limit=2&before=2');
    expect([last.entries.map((e) => e.seq), last.more]).toEqual([[1], false]);
    expect((await page(room.file, '?before=1')).entries).toEqual([]);
    // A limit over 200 is 200.
    expect((await page(room.file, '?limit=1000')).entries).toHaveLength(5);
  });

  test('for a sheet, and a range of it by the cells as they were when changed', async () => {
    const room = await opened();
    await made(
      room,
      [setCell(4, 1, 'at B5')],
      [{ type: 'insertRows', sheet: SHEET, at: 0, count: 1 }],
      [{ type: 'addSheet', id: 'two', name: 'Two' }],
      [setCell(0, 0, 'on Two', 'two')],
      [{ type: 'setFormat', sheet: SHEET, range: r(0, 0, 9, 9), format: { bold: true } }],
      [{ type: 'freeze', sheet: SHEET, rows: 1, columns: 0 }],
      [
        {
          type: 'setDefinedName',
          definition: { id: 'n', name: 'Rate', sheet: SHEET, refersTo: '=1' },
        },
      ],
    );
    const seqs = async (query: string) => (await page(room.file, query)).entries.map((e) => e.seq);
    expect(await seqs('')).toEqual([7, 6, 5, 4, 3, 2, 1]);
    expect(await seqs('?sheet=two')).toEqual([4, 3]);
    expect(await seqs(`?sheet=${SHEET}`)).toEqual([6, 5, 2, 1]);
    // B5 was typed before the row went in above it; the row inserted is row 1.
    expect(await seqs(`?sheet=${SHEET}&range=B5`)).toEqual([5, 1]);
    expect(await seqs(`?sheet=${SHEET}&range=B6`)).toEqual([5]);
    expect(await seqs(`?sheet=${SHEET}&range=$A$1:C1`)).toEqual([5, 2]);
    expect(await seqs(`?sheet=${SHEET}&range=Z:Z`)).toEqual([2]);
    expect(await seqs(`?sheet=${SHEET}&range=5:5`)).toEqual([5, 1]);
    const filtered = await page(room.file, `?sheet=${SHEET}&limit=2`);
    expect([filtered.entries.map((e) => e.seq), filtered.more]).toEqual([[6, 5], true]);
  });

  test('what is not a query of it is refused', async () => {
    const { file } = await opened();
    for (const query of [
      '?limit=0',
      '?limit=two',
      '?before=-1',
      '?before=1.5',
      '?range=B2',
      `?sheet=${SHEET}&range=B`,
      `?sheet=${SHEET}&range=B2:C3:D4`,
      `?sheet=${SHEET}&range=A1048577`,
      '?sheet=',
    ]) {
      const response = await history(file, query);
      expect([query, response.status, await response.json()]).toEqual([
        query,
        400,
        { error: 'invalid_request' },
      ]);
    }
  });
});

describe('who may read it', () => {
  test('anyone who may open the file: its owner, a viewer, a guest by its link', async () => {
    const room = await opened();
    await made(room, [setCell(0, 0, 'x')]);
    const { file } = room;
    expect(await history(file, '', null).then((response) => response.status)).toBe(401);
    const kim = await signIn(server, 'kim@example.com');
    const refused = await history(file, '', kim);
    expect([refused.status, await refused.json()]).toEqual([404, { error: 'not_found' }]);
    expect((await history(crypto.randomUUID())).status).toBe(404);

    await post(
      server,
      `/api/files/${file}/invite`,
      { email: 'kim@example.com', role: 'view' },
      {
        Cookie: sam,
      },
    );
    expect((await page(file, '', kim)).entries).toHaveLength(1);

    const link = await post(
      server,
      `/api/files/${file}/link`,
      { enabled: true, role: 'view' },
      {
        Cookie: sam,
      },
    );
    const { path } = (await link.json()) as { path: string };
    const guest = sessionOf(
      await post(server, '/api/links/open', { token: path.replace('/#/link/', ''), name: 'Alex' }),
    );
    expect((await page(file, '', guest)).entries).toHaveLength(1);
    await post(server, `/api/files/${file}/link/revoke`, {}, { Cookie: sam });
    expect((await history(file, '', guest)).status).toBe(404);
  });
});

describe('changes placed before summaries were kept', () => {
  test('are said the first time history reaches them, from the snapshot before them', async () => {
    const { file } = await opened('first');
    const room = await server.room(file);
    // More than one snapshot's worth, as an agent places them (no limit of a device's).
    const count = 230;
    for (let i = 0; i < count; i++) {
      const ops: Op[] =
        i % 100 === 50
          ? [{ type: 'insertRows', sheet: SHEET, at: 0, count: 1 }]
          : [setCell(i % 7, i % 5, `v${i}`)];
      const placed = await room.applyAsAgent(change(ops), i);
      expect(placed.placed).toBe(true);
    }
    const all = async () => {
      const entries: HistoryEntry[] = [];
      let before = '';
      for (;;) {
        const next = await page(file, `?limit=200${before}`);
        entries.push(...next.entries);
        if (!next.more) return entries;
        before = `&before=${next.entries.at(-1)?.seq}`;
      }
    };
    const kept = await all();
    expect(kept).toHaveLength(count);
    const filtered = (await page(file, `?sheet=${SHEET}&range=A1`)).entries;

    // As a room of before: no summaries at all (the room keeps none in memory).
    await server.roomSql(file, 'DELETE FROM summaries');
    await server.roomSql(file, 'DELETE FROM touches');
    const snapshots = await server.roomSql(file, 'SELECT seq FROM snapshots');
    expect(snapshots.map((row) => row['seq'])).toEqual([0, 200]);

    // The newest page only needs the newest snapshot's.
    const newest = await page(file, '?limit=10');
    expect(newest.entries).toEqual(kept.slice(0, 10));
    const said = await server.roomSql(file, 'SELECT COUNT(*) AS n FROM summaries');
    expect(said[0]?.['n']).toBeLessThan(count);

    expect(await page(file, `?sheet=${SHEET}&range=A1`)).toMatchObject({ entries: filtered });
    expect(await all()).toEqual(kept);
  }, 60_000);
});
