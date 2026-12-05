// Where each one is (presence, packages/core/src/protocol.ts): devices' presence passed on by
// their room, kept with each connection across hibernation; and agents', from their scripts
// (`run`), driven by the SDK's MCP client on workbooks in their rooms.

import type { Presence } from '@usual-office/core/protocol';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';

import { MAX_PRESENCE_RANGES, PRESENCE_BURST, presenceOf } from '../src/rooms/presence.ts';
import { agentLink, connect, makeFile, mcpClient, run, script } from './agents.ts';
import { Device, setCell, upload } from './rooms.ts';
import { AGENT_ORIGIN, post, type Server, sessionOf, signIn, startServer } from './worker.ts';

let server: Server;
beforeAll(async () => {
  server = await startServer({ origin: AGENT_ORIGIN, memoryWorkbooks: false });
});
afterAll(() => server.dispose());

let sam: string;
let samId: string;
let n = 0;
/** A fresh address: the server allows so many sign-ins per address. */
const address = (name: string) => `${name}-${++n}@example.com`;
let samEmail: string;
beforeEach(async () => {
  await server.reset();
  samEmail = address('sam');
  sam = await signIn(server, samEmail);
  const me = (await (await server.fetch('/api/me', { headers: { Cookie: sam } })).json()) as {
    account: { id: string };
  };
  samId = me.account.id;
});

const SHEET = 'sheet-1';

function at(row: number, col: number, more: Partial<Presence> = {}): Presence {
  return {
    sheet: SHEET,
    ranges: [{ startRow: row, startCol: col, endRow: row, endCol: col }],
    active: { row, col },
    ...more,
  };
}

/** Devices of Sam's on a new file of Sam's, said hello, each having had its `peers`. */
async function room(devices: number) {
  const file = await upload(server, sam);
  const opened: Device[] = [];
  for (let i = 0; i < devices; i++) opened.push(await join(file, sam, opened));
  return { file, devices: opened };
}

/** A device joins: said hello, its `peers` read, and the others' news of it read. */
async function join(file: string, cookie: string, others: Device[] = []): Promise<Device> {
  const device = await Device.open(server, file, cookie);
  await device.hello(file);
  await device.presence('peers');
  for (const other of others) await other.presence('peer');
  return device;
}

/** Waits until every message `device` was sent before now has come. */
async function settled(device: Device, file: string) {
  // A change: answered after everything before it on the connection.
  const head = await (await server.room(file)).head();
  device.submit(device.envelope([setCell(900, 0, crypto.randomUUID())]), head);
  expect((await device.answer()).type).toBe('ack');
}

describe('devices', () => {
  test("a device's presence is passed on to the others, with who it is, never back to it", async () => {
    const file = await upload(server, sam);
    const a = await join(file, sam);
    const b = await join(file, sam, [a]);
    const c = await join(file, sam, [a, b]);
    a.send({ type: 'presence', presence: at(2, 3) });
    const toB = await b.presence('peer');
    expect(toB.peer).toEqual({
      id: expect.any(String),
      author: { id: samId, name: samEmail },
      kind: 'person',
      presence: at(2, 3),
      at: expect.any(Number),
    });
    expect((await c.presence('peer')).peer).toEqual(toB.peer);
    await settled(a, file);
    expect(a.unreadPresence).toEqual([]);
  });

  test('on a page, the element selected is passed on (decision 0022)', async () => {
    const file = await upload(server, sam);
    const a = await join(file, sam);
    const b = await join(file, sam, [a]);
    a.send({ type: 'presence', presence: { ...at(0, 0), element: 'u12' } });
    expect((await b.presence('peer')).peer.presence).toEqual({ ...at(0, 0), element: 'u12' });
    // Kept for one who joins after.
    const c = await Device.open(server, file, sam);
    await c.hello(file);
    const { peers } = await c.presence('peers');
    expect(peers.some((p) => p.presence?.element === 'u12')).toBe(true);
  });

  test('in a document, the selection in its text is passed on (decision 0029)', async () => {
    const file = await upload(server, sam);
    const a = await join(file, sam);
    const b = await join(file, sam, [a]);
    const text = {
      anchor: { paragraph: '📄'.repeat(256), at: 2 },
      focus: { paragraph: '📝'.repeat(256), at: 0 },
    };
    a.send({ type: 'presence', presence: { ...at(0, 0), text } });
    expect((await b.presence('peer')).peer.presence).toEqual({ ...at(0, 0), text });
    // Kept for one who joins after.
    const c = await Device.open(server, file, sam);
    await c.hello(file);
    const { peers } = await c.presence('peers');
    expect(peers.some((p) => p.presence?.text?.focus.paragraph === text.focus.paragraph)).toBe(
      true,
    );
  });

  test("a device that joins is sent everyone else's (`peers`), and the others are told of it", async () => {
    const { file, devices } = await room(2);
    const [a, b] = devices as [Device, Device];
    a.send({ type: 'presence', presence: at(1, 1) });
    const aPeer = (await b.presence('peer')).peer;
    const c = await Device.open(server, file, sam);
    await c.hello(file);
    const { peers } = await c.presence('peers');
    expect(peers).toHaveLength(2);
    expect(peers.find((p) => p.id === aPeer.id)).toEqual(aPeer);
    const bPeer = peers.find((p) => p.id !== aPeer.id);
    expect(bPeer).toEqual({
      id: expect.any(String),
      author: { id: samId, name: samEmail },
      kind: 'person',
      at: expect.any(Number),
    });
    // To the others, who came: with no presence until it says.
    const came = (await a.presence('peer')).peer;
    expect(came.presence).toBeUndefined();
    expect((await b.presence('peer')).peer).toEqual(came);
    expect(came.id).not.toBe(aPeer.id);
    expect(came.id).not.toBe(bPeer?.id);
  });

  test('`null` says nowhere: passed on with no presence', async () => {
    const { devices } = await room(2);
    const [a, b] = devices as [Device, Device];
    a.send({ type: 'presence', presence: at(1, 1) });
    await b.presence('peer');
    a.send({ type: 'presence', presence: null });
    const { peer } = await b.presence('peer');
    expect(peer.presence).toBeUndefined();
    expect(peer.kind).toBe('person');
  });

  test('a connection closed, the others are told it left', async () => {
    const { file, devices } = await room(2);
    const [a, b] = devices as [Device, Device];
    a.send({ type: 'presence', presence: at(0, 0) });
    const { peer } = await b.presence('peer');
    a.close();
    expect(await b.presence('peer_left')).toEqual({ type: 'peer_left', id: peer.id });
    const c = await Device.open(server, file, sam);
    await c.hello(file);
    const { peers } = await c.presence('peers');
    expect(peers).toHaveLength(1);
    expect(peers.map((p) => p.id)).not.toContain(peer.id);
  });

  test('a pointer is passed on; only the fields of the protocol are', async () => {
    const { devices } = await room(2);
    const [a, b] = devices as [Device, Device];
    a.send({
      type: 'presence',
      presence: {
        ...at(4, 2),
        pointer: { row: 4, col: 2, x: 0.25, y: 1, extra: 'no' },
        ranges: [{ startRow: 9, startCol: 5, endRow: 4, endCol: 2, color: 'red' }],
        name: 'someone else',
      },
    });
    expect((await b.presence('peer')).peer.presence).toEqual({
      sheet: SHEET,
      ranges: [{ startRow: 4, startCol: 2, endRow: 9, endCol: 5 }],
      active: { row: 4, col: 2 },
      pointer: { row: 4, col: 2, x: 0.25, y: 1 },
    });
  });

  test('a presence that is not one closes the connection, as any message not of the protocol', async () => {
    const file = await upload(server, sam);
    const range = { startRow: 0, startCol: 0, endRow: 0, endCol: 0 };
    const junk: unknown[] = [
      undefined,
      'here',
      { ...at(0, 0), sheet: 7 },
      { ...at(0, 0), sheet: '' },
      { ...at(0, 0), ranges: [] },
      { ...at(0, 0), ranges: Array.from({ length: MAX_PRESENCE_RANGES + 1 }, () => range) },
      { ...at(0, 0), ranges: [{ ...range, startRow: -1 }] },
      { ...at(0, 0), ranges: [{ ...range, endCol: 16_384 }] },
      { ...at(0, 0), ranges: [{ ...range, endRow: 1.5 }] },
      { ...at(0, 0), active: undefined },
      { ...at(0, 0), active: { row: 0, col: '0' } },
      { ...at(0, 0), pointer: { row: 0, col: 0, x: 1.5, y: 0 } },
      { ...at(0, 0), pointer: { row: 0, col: 0, x: 0.5 } },
      { ...at(0, 0), element: '' },
      { ...at(0, 0), element: 'has space' },
      { ...at(0, 0), element: 7 },
      { ...at(0, 0), text: { anchor: { paragraph: 'p1', at: 0 } } },
      {
        ...at(0, 0),
        text: { anchor: { paragraph: '', at: 0 }, focus: { paragraph: 'p1', at: 0 } },
      },
      {
        ...at(0, 0),
        text: { anchor: { paragraph: 'p1', at: -1 }, focus: { paragraph: 'p1', at: 0 } },
      },
      {
        ...at(0, 0),
        text: { anchor: { paragraph: 'p1', at: 0.5 }, focus: { paragraph: 'p1', at: 0 } },
      },
      { ...at(0, 0), text: 'p1' },
    ];
    for (const presence of junk) {
      const device = await Device.open(server, file, sam);
      await device.hello(file);
      device.send({ type: 'presence', presence });
      expect((await device.closed).code, JSON.stringify(presence)).toBe(1008);
    }
    // Before hello, as a change before hello.
    const early = await Device.open(server, file, sam);
    early.send({ type: 'presence', presence: at(0, 0) });
    expect((await early.closed).code).toBe(1008);
  });

  test(`past ${PRESENCE_BURST} at once, presence is dropped, and the connection kept`, async () => {
    const { file, devices } = await room(2);
    const [a, b] = devices as [Device, Device];
    const sent = PRESENCE_BURST * 3;
    for (let row = 0; row < sent; row++) a.send({ type: 'presence', presence: at(row, 0) });
    await settled(a, file);
    // b has been sent `change` after all that was passed on of a's.
    await b.expect('change');
    const passed = b.unreadPresence;
    expect(passed.length).toBeGreaterThanOrEqual(PRESENCE_BURST);
    expect(passed.length).toBeLessThan(sent);
    // The first are passed on, in order.
    expect(
      passed.slice(0, PRESENCE_BURST).map((m) => m.type === 'peer' && m.peer.presence?.active.row),
    ).toEqual(Array.from({ length: PRESENCE_BURST }, (_, row) => row));
  });

  test("a viewer's presence is passed on, and it is sent the others'", async () => {
    const { file, devices } = await room(1);
    const [a] = devices as [Device];
    const kimEmail = address('kim');
    await post(
      server,
      `/api/files/${file}/invite`,
      { email: kimEmail, role: 'view' },
      { Cookie: sam },
    );
    const kim = await signIn(server, kimEmail);
    const viewer = await Device.open(server, file, kim);
    expect((await viewer.hello(file)).joined.role).toBe('view');
    expect((await viewer.presence('peers')).peers).toHaveLength(1);
    await a.presence('peer');
    viewer.send({ type: 'presence', presence: at(5, 5) });
    const { peer } = await a.presence('peer');
    expect(peer).toMatchObject({ kind: 'person', author: { name: kimEmail }, presence: at(5, 5) });
    a.send({ type: 'presence', presence: at(6, 6) });
    expect((await viewer.presence('peer')).peer.presence).toEqual(at(6, 6));
  });

  test("a guest's presence is passed on as a guest's, under the name they typed", async () => {
    const { file, devices } = await room(1);
    const [a] = devices as [Device];
    const link = await post(
      server,
      `/api/files/${file}/link`,
      { enabled: true, role: 'edit' },
      { Cookie: sam },
    );
    const { path } = (await link.json()) as { path: string };
    // The longest name a guest may type.
    const name = '名'.repeat(60);
    const opened = await post(server, '/api/links/open', {
      token: path.replace('/#/link/', ''),
      name,
    });
    const guest = await Device.open(server, file, sessionOf(opened));
    await guest.hello(file);
    await guest.presence('peers');
    expect((await a.presence('peer')).peer).toMatchObject({ kind: 'guest', author: { name } });
    guest.send({ type: 'presence', presence: at(7, 7) });
    expect((await a.presence('peer')).peer).toMatchObject({
      kind: 'guest',
      author: { id: expect.stringMatching(/^guest:/), name },
      presence: at(7, 7),
    });
  });

  test('the largest presence is kept with a connection, across hibernation', async () => {
    // The longest address an account may have: who it is is kept with its presence.
    const tail = `-${++n}@example.com`;
    const email = `${'a'.repeat(254 - tail.length)}${tail}`;
    const cookie = await signIn(server, email);
    const { file, devices } = await room(1);
    const [a] = devices as [Device];
    await post(server, `/api/files/${file}/invite`, { email, role: 'edit' }, { Cookie: sam });
    const them = await join(file, cookie, [a]);
    const largest: Presence = {
      sheet: crypto.randomUUID(),
      ranges: Array.from({ length: MAX_PRESENCE_RANGES }, () => ({
        startRow: 1_048_570,
        startCol: 16_380,
        endRow: 1_048_575,
        endCol: 16_383,
      })),
      active: { row: 1_048_575, col: 16_383 },
      pointer: { row: 1_048_575, col: 16_383, x: 0.123_456_789, y: 0.987_654_321 },
    };
    them.send({ type: 'presence', presence: largest });
    const { peer } = await a.presence('peer');
    expect(peer).toMatchObject({ author: { name: email }, presence: largest });
    await server.hibernate(file);
    const c = await Device.open(server, file, sam);
    await c.hello(file);
    const { peers } = await c.presence('peers');
    expect(peers.find((p) => p.id === peer.id)).toEqual(peer);
  });

  test('put away and woken, a room still has where each one is, and passes it on', async () => {
    const { file, devices } = await room(2);
    const [a, b] = devices as [Device, Device];
    a.send({ type: 'presence', presence: at(3, 3) });
    const before = (await b.presence('peer')).peer;
    await server.hibernate(file);
    const c = await Device.open(server, file, sam);
    await c.hello(file);
    const { peers } = await c.presence('peers');
    expect(peers.find((p) => p.id === before.id)).toEqual(before);
    await a.presence('peer');
    await b.presence('peer');
    await server.hibernate(file);
    a.send({ type: 'presence', presence: at(4, 4) });
    const after = (await b.presence('peer')).peer;
    expect(after.id).toBe(before.id);
    expect(after.presence).toEqual(at(4, 4));
    expect((await c.presence('peer')).peer).toEqual(after);
    // Gone while put away: the others are told.
    await server.hibernate(file);
    a.close();
    expect(await b.presence('peer_left')).toEqual({ type: 'peer_left', id: before.id });
  });

  test('presence keeps no storage: nothing of it is in the room', async () => {
    const { file, devices } = await room(2);
    const [a, b] = devices as [Device, Device];
    a.send({ type: 'presence', presence: at(1, 2) });
    await b.presence('peer');
    expect(await server.roomSql(file, 'SELECT COUNT(*) AS n FROM changes')).toEqual([{ n: 0 }]);
    expect(await server.roomSql(file, 'SELECT COUNT(*) AS n FROM agent_peers')).toEqual([{ n: 0 }]);
  });
});

/** Sam's agent (connected with OAuth), a file it made, and Sam's device on it. */
async function agentRoom() {
  const { tokens } = await connect(server, samEmail, 'Claude');
  const agent = await mcpClient(server, tokens.access_token);
  const file = await makeFile(agent, 'Budget');
  const device = await join(file, sam);
  const { result } = await script(
    agent,
    `return (await workbooks.open(${JSON.stringify(file)})).sheet('Sheet1').id;`,
  );
  // Where it opened the file, to find its sheet.
  await device.presence('peer');
  return { agent, file, sheet: result as string, device };
}

/** A script that opens the file, and does `then` in it (`wb`). */
const inFile = (file: string, then = '') =>
  `const wb = await workbooks.open(${JSON.stringify(file)});\nconst sheet = wb.sheet('Sheet1');\n${then}`;

const agentAuthor = (email: string) => ({
  id: expect.stringMatching(/^agent:/),
  name: `Claude (for ${email})`,
});

/** One cell. */
const one = (row: number, col: number) => ({
  startRow: row,
  startCol: col,
  endRow: row,
  endCol: col,
});

describe('agents', () => {
  test('opening a file, an agent is shown in it, at the top of its first tab (`read`)', async () => {
    const { agent, file, sheet, device } = await agentRoom();
    await script(agent, inFile(file, "sheet.range('B2:C4').values;"));
    const { peer } = await device.presence('peer');
    expect(peer).toEqual({
      id: expect.stringMatching(/^agent:/),
      author: agentAuthor(samEmail),
      kind: 'agent',
      presence: { sheet, ranges: [one(0, 0)], active: { row: 0, col: 0 } },
      activity: 'read',
      at: expect.any(Number),
    });
    // Its ID is its envelopes' device, as its changes are credited.
    expect(peer.id).toBe(peer.author.id);
    expect(device.unreadPresence).toEqual([]);
  });

  test('writing, its cursor goes to the cells its script changed, once the change is placed (`write`)', async () => {
    const { agent, file, sheet, device } = await agentRoom();
    await script(
      agent,
      inFile(
        file,
        `sheet.range('B2').setValues([['1', '2'], ['3', '4']]);
         wb.ops([{ type: 'setCell', sheet: sheet.id, row: 6, col: 0, input: '6' }]);`,
      ),
    );
    expect((await device.presence('peer')).peer.activity).toBe('read');
    await device.expect('change');
    const { peer } = await device.presence('peer');
    expect(peer).toMatchObject({
      kind: 'agent',
      activity: 'write',
      // The cells it changed, in one range around them.
      presence: { sheet, ranges: [{ startRow: 1, startCol: 0, endRow: 6, endCol: 2 }] },
    });
    // The change came first: the cells have changed when the cursor arrives.
    expect(device.received.indexOf('change')).toBeLessThan(device.received.lastIndexOf('peer'));
    expect(device.unreadPresence).toEqual([]);
  });

  test('[AGENTS-DOCS-010] writing in a document, its caret goes to where its script last wrote there', async () => {
    const { agent, file, device } = await agentRoom();
    const { result } = await script(
      agent,
      inFile(
        file,
        `const memo = wb.addDoc('Memo', { markdown: '# Notes\\n\\nFirst point.' });
         return [memo.id, ...memo.paragraphs.map((p) => p.id)];`,
      ),
    );
    const [doc, , second] = result as string[];
    expect((await device.presence('peer')).peer.activity).toBe('read');
    await device.expect('change');
    const written = (await device.presence('peer')).peer;
    // The document written whole: the end of its last paragraph ("First point.").
    const end = { paragraph: second, at: 12 };
    expect(written).toMatchObject({
      kind: 'agent',
      activity: 'write',
      presence: { sheet: doc, ranges: [one(0, 0)], text: { anchor: end, focus: end } },
    });

    await script(agent, inFile(file, `wb.doc('Memo').find('point')[0].setFormat({ bold: true });`));
    expect((await device.presence('peer')).peer.activity).toBe('read');
    await device.expect('change');
    // Text formatted: around it.
    expect((await device.presence('peer')).peer.presence?.text).toEqual({
      anchor: { paragraph: second, at: 6 },
      focus: { paragraph: second, at: 11 },
    });
    expect(device.unreadPresence).toEqual([]);
  });

  test('a script shows its last write when it edits both a sheet and a document', async () => {
    const { agent, file, sheet, device } = await agentRoom();
    await script(agent, inFile(file, "wb.addDoc('Memo');"));
    await device.presence('peer');
    await device.presence('peer');
    const { result } = await script(
      agent,
      inFile(
        file,
        `
      const memo = wb.doc('Memo');
      sheet.range('C4').setValues([[1]]);
      const last = memo.appendParagraph('done');
      return [memo.id, last.id];`,
      ),
    );
    const [doc, paragraph] = result as string[];
    await device.presence('peer');
    const end = { paragraph, at: 4 };
    expect((await device.presence('peer')).peer.presence).toEqual({
      sheet: doc,
      active: { row: 0, col: 0 },
      ranges: [one(0, 0)],
      text: { anchor: end, focus: end },
    });

    await script(
      agent,
      inFile(
        file,
        `
      wb.doc('Memo').appendParagraph('more');
      sheet.range('C4').setValues([[2]]);`,
      ),
    );
    await device.presence('peer');
    expect((await device.presence('peer')).peer.presence).toEqual({
      sheet,
      active: { row: 3, col: 2 },
      ranges: [one(3, 2)],
    });
  });

  test('a script that only lists files, or changes nothing, is not shown writing', async () => {
    const { agent, file, device } = await agentRoom();
    await script(agent, 'return await workbooks.list();');
    await script(agent, inFile(file));
    expect((await device.presence('peer')).peer.activity).toBe('read');
    // A script that throws sends nothing: there is nothing it wrote to show.
    const thrown = await run(agent, inFile(file, "sheet.range('A1').setValues([[1]]);\nthrow 0;"));
    expect(thrown.isError).toBe(true);
    expect((await device.presence('peer')).peer.activity).toBe('read');
    expect(device.unreadPresence).toEqual([]);
  });

  test('a change touching many ranges is shown in at most so many', async () => {
    const { agent, file, device } = await agentRoom();
    const operations = `Array.from({ length: ${MAX_PRESENCE_RANGES + 10} }, (_, i) => ({
      type: 'setFormat',
      sheet: sheet.id,
      range: { startRow: i * 2, startCol: 0, endRow: i * 2, endCol: 0 },
      format: { bold: true },
    }))`;
    await script(agent, inFile(file, `wb.ops(${operations});`));
    await device.presence('peer');
    const { peer } = await device.presence('peer');
    expect(peer.activity).toBe('write');
    expect(peer.presence?.ranges.length).toBeGreaterThan(0);
    expect(peer.presence?.ranges.length).toBeLessThanOrEqual(MAX_PRESENCE_RANGES);
  });

  test('a device that joins is sent the agents there, with what they did last', async () => {
    const { agent, file, sheet, device } = await agentRoom();
    await script(agent, inFile(file));
    const { peer } = await device.presence('peer');
    const other = await Device.open(server, file, sam);
    await other.hello(file);
    const { peers } = await other.presence('peers');
    expect(peers.find((p) => p.kind === 'agent')).toEqual(peer);
    expect(peer.presence?.sheet).toBe(sheet);
    // Its presence is a minute's, kept only for that.
    expect(await server.roomSql(file, 'SELECT id FROM agent_peers')).toEqual([{ id: peer.id }]);
  });

  test('an agent with no script in the file for a minute is gone: dropped, and devices told', async () => {
    const { agent, file, device } = await agentRoom();
    await script(agent, inFile(file));
    const { peer } = await device.presence('peer');
    // A minute passes.
    await server.roomSql(file, 'UPDATE agent_peers SET at = at - 60000');
    const other = await Device.open(server, file, sam);
    await other.hello(file);
    expect((await other.presence('peers')).peers.filter((p) => p.kind === 'agent')).toEqual([]);
    expect(await device.presence('peer_left')).toEqual({ type: 'peer_left', id: peer.id });
    expect(await server.roomSql(file, 'SELECT id FROM agent_peers')).toEqual([]);
  });

  test('a gone agent is dropped on time, with nothing else happening (an alarm)', async () => {
    const { agent, file, device } = await agentRoom();
    await script(agent, inFile(file));
    const first = (await device.presence('peer')).peer;
    // Nearly a minute passes for the first agent; another agent (an agent link) comes, and the
    // room wakes when the first one's minute is up, two seconds on.
    await server.roomSql(file, 'UPDATE agent_peers SET at = at - 58000');
    const { token } = await agentLink(server, sam, file, 'view', 'Helper');
    const helper = await mcpClient(server, token);
    await script(helper, inFile(file));
    const second = (await device.presence('peer')).peer;
    expect(second).toMatchObject({
      id: expect.stringMatching(/^link:/),
      author: { name: `Helper (for ${samEmail})` },
      kind: 'agent',
      activity: 'read',
    });
    expect(await device.presence('peer_left')).toEqual({ type: 'peer_left', id: first.id });
    expect(await server.roomSql(file, 'SELECT id FROM agent_peers')).toEqual([{ id: second.id }]);
  });

  test('a script in the file moves its minute on, and it stays one peer', async () => {
    const { agent, file, device } = await agentRoom();
    await script(agent, inFile(file));
    const first = (await device.presence('peer')).peer;
    await server.roomSql(file, 'UPDATE agent_peers SET at = at - 50000');
    await script(agent, inFile(file));
    const again = (await device.presence('peer')).peer;
    expect(again.id).toBe(first.id);
    expect(await server.roomSql(file, 'SELECT id, at FROM agent_peers')).toEqual([
      { id: first.id, at: again.at },
    ]);
    expect(again.at).toBeGreaterThanOrEqual(first.at);
  });
});

test('text presence accepts paragraph IDs up to 256 Unicode characters', () => {
  for (const paragraph of ['p'.repeat(101), '📄'.repeat(256), '📄'.repeat(257)]) {
    const place = { paragraph, at: 0 };
    const presence = at(0, 0, { text: { anchor: place, focus: place } });
    expect(presenceOf(presence)).toEqual([...paragraph].length <= 256 ? presence : undefined);
  }
});
