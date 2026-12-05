// A file's room, through its WebSocket (packages/core/src/protocol.ts): devices as sockets to
// the Worker in workerd, as the app's are.

import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';

import {
  CHANGE_BURST,
  MAX_CHANGE_BYTES,
  MAX_WORKBOOK_BYTES,
  SNAPSHOT_CHANGES,
} from '../src/rooms/limits.ts';
import { metaOf, scriptWorld } from '../../../packages/sdk/test/harness.ts';
import { submitScriptChange } from '../src/mcp/submit.ts';
import { bodyParagraphs, engineVersion, Workbook } from '@usual-office/core';
import {
  change as offlineChange,
  Device,
  inputAt,
  setCell,
  upload,
  workbookFile,
  workbookOf,
} from './rooms.ts';
import { post, type Server, signIn, startServer } from './worker.ts';

let server: Server;
let sam: string;
beforeAll(async () => {
  server = await startServer();
});
afterAll(() => server.dispose());
beforeEach(async () => {
  await server.reset();
  sam = await signIn(server, 'sam@example.com');
});

/** Sam's file with `inputs` in column A, and devices of Sam's connected to it, said hello. */
async function room(devices: number, ...inputs: string[]) {
  const file = await upload(server, sam, workbookFile(...inputs));
  const opened = [];
  for (let i = 0; i < devices; i++) {
    const device = await Device.open(server, file, sam);
    await device.hello(file);
    opened.push(device);
  }
  return { file, devices: opened };
}

describe('hello', () => {
  test('a device with no copy is welcomed with the file and who it is', async () => {
    const file = await upload(server, sam, workbookFile('one'));
    const device = await Device.open(server, file, sam);
    const { joined, welcome } = await device.hello(file);
    const me = (await (await server.fetch('/api/me', { headers: { Cookie: sam } })).json()) as {
      account: { id: string };
    };
    expect(joined).toEqual({
      type: 'joined',
      author: { id: me.account.id, name: 'sam@example.com' },
      role: 'edit',
    });
    expect(welcome.head).toBe(0);
    expect(welcome.changes).toEqual([]);
    expect(welcome.snapshot?.seq).toBe(0);
    using workbook = workbookOf(welcome);
    expect(inputAt(workbook, 0, 0)).toBe('one');
  });

  test('a device with a copy is sent only the changes after it', async () => {
    const { file, devices } = await room(1);
    const [a] = devices as [Device];
    for (let base = 0; base < 3; base++) {
      a.submit(a.envelope([setCell(base, 0, `${base}`)]), base);
      await a.expect('ack');
    }
    const b = await Device.open(server, file, sam);
    const { welcome } = await b.hello(file, 1);
    expect(welcome.snapshot).toBeUndefined();
    expect(welcome.head).toBe(3);
    expect(welcome.changes.map(({ seq }) => seq)).toEqual([2, 3]);
    // At the head, nothing.
    const c = await Device.open(server, file, sam);
    expect((await c.hello(file, 3)).welcome).toEqual({ type: 'welcome', head: 3, changes: [] });
  });

  test('a device ahead of the order is sent the file, as one with no copy', async () => {
    const { file } = await room(0);
    const device = await Device.open(server, file, sam);
    const { welcome } = await device.hello(file, 7);
    expect(welcome.snapshot?.seq).toBe(0);
  });

  test('a hello for another file is denied, and the connection closed', async () => {
    const { file } = await room(0);
    const device = await Device.open(server, file, sam);
    device.send({ type: 'hello', file: 'another', seq: 0, engine: '0.1.0' });
    expect(await device.next()).toEqual({ type: 'denied', reason: 'no_access' });
    expect((await device.closed).code).toBe(4003);
  });

  test('an older engine is told to update, and its changes are not taken', async () => {
    const { file } = await room(0);
    const device = await Device.open(server, file, sam);
    device.send({ type: 'hello', file, seq: 0, engine: '0.0.9' });
    expect(await device.next()).toEqual({ type: 'update', engine: engineVersion() });
    device.submit(device.envelope([setCell(0, 0, 'x')]), 0);
    expect(await device.next()).toEqual({ type: 'update', engine: engineVersion() });
  });

  test('a newer engine than the server is asked to come back later', async () => {
    const { file } = await room(0);
    const device = await Device.open(server, file, sam);
    device.send({ type: 'hello', file, seq: 0, engine: '9.0.0' });
    expect((await device.closed).code).toBe(1013);
  });

  test('a change before hello, or a message that is not the protocol, closes it', async () => {
    const { file } = await room(0);
    const early = await Device.open(server, file, sam);
    early.submit(early.envelope([setCell(0, 0, 'x')]), 0);
    expect((await early.closed).code).toBe(1008);
    const garbled = await Device.open(server, file, sam);
    garbled.send({ type: 'shout' });
    expect((await garbled.closed).code).toBe(1008);
  });
});

describe('submit', () => {
  test('placed in order: acked to its device, sent to the others, credited to the account', async () => {
    const { devices } = await room(2);
    const [a, b] = devices as [Device, Device];
    const sent = [0, 1, 2].map((i) => a.envelope([setCell(i, 0, `${i}`)]));
    for (const [base, envelope] of sent.entries()) a.submit(envelope, base);
    for (const [i, envelope] of sent.entries()) {
      expect(await a.next()).toEqual({ type: 'ack', id: envelope.id, seq: i + 1 });
    }
    for (const [i, envelope] of sent.entries()) {
      const change = await b.expect('change');
      expect(change.placed.seq).toBe(i + 1);
      expect(change.placed.envelope).toEqual({
        ...envelope,
        // The room credits the change to whoever is connected, whatever the envelope said.
        author: { id: expect.any(String), name: 'sam@example.com' },
      });
    }
  });

  test('a change on an older copy is stale; moved and sent again, it is placed', async () => {
    const { devices } = await room(2);
    const [a, b] = devices as [Device, Device];
    a.submit(a.envelope([setCell(0, 0, 'a')]), 0);
    await a.expect('ack');
    const late = b.envelope([setCell(1, 0, 'b')]);
    b.submit(late, 0);
    expect((await b.expect('change')).placed.seq).toBe(1);
    expect(await b.next()).toEqual({ type: 'stale', id: late.id, head: 1 });
    b.submit(late, 1);
    expect(await b.next()).toEqual({ type: 'ack', id: late.id, seq: 2 });
    expect((await a.expect('change')).placed.envelope.id).toBe(late.id);
  });

  test('a change the engine refuses is refused with its code, and not placed', async () => {
    const { file, devices } = await room(2);
    const [a, b] = devices as [Device, Device];
    const bad = a.envelope([setCell(0, 0, 'x', 'no-such-sheet')]);
    a.submit(bad, 0);
    const refused = await a.expect('refused');
    expect(refused).toMatchObject({ id: bad.id, code: 'unknown_sheet' });
    // The head did not move: the next change at 0 is placed at 1, and is the first B sees.
    const good = a.envelope([setCell(0, 0, 'x')]);
    a.submit(good, 0);
    expect(await a.next()).toEqual({ type: 'ack', id: good.id, seq: 1 });
    expect((await b.expect('change')).placed.envelope.id).toBe(good.id);
    const fresh = await Device.open(server, file, sam);
    expect((await fresh.hello(file)).welcome.changes.map((c) => c.seq)).toEqual([1]);
  });

  test('a change sent again after it was placed is acked as it was, not placed twice', async () => {
    const { devices } = await room(1);
    const [a] = devices as [Device];
    const envelope = a.envelope([setCell(0, 0, 'once')]);
    a.submit(envelope, 0);
    await a.expect('ack');
    a.submit(envelope, 0);
    expect(await a.next()).toEqual({ type: 'ack', id: envelope.id, seq: 1 });
  });

  test('a change on a copy ahead of the order closes the connection, to start afresh', async () => {
    const { devices } = await room(1);
    const [a] = devices as [Device];
    a.submit(a.envelope([setCell(0, 0, 'x')]), 5);
    expect((await a.closed).code).toBe(4009);
  });

  test('changes placed are what a device with no copy is welcomed with', async () => {
    const { file, devices } = await room(1, 'start');
    const [a] = devices as [Device];
    a.submit(a.envelope([{ type: 'insertRows', sheet: 'sheet-1', at: 0, count: 1 }]), 0);
    await a.expect('ack');
    a.submit(a.envelope([setCell(0, 0, 'top')]), 1);
    await a.expect('ack');
    const b = await Device.open(server, file, sam);
    using workbook = workbookOf((await b.hello(file)).welcome);
    expect(inputAt(workbook, 0, 0)).toBe('top');
    expect(inputAt(workbook, 1, 0)).toBe('start');
  });
});

describe('access', () => {
  test('signed out, or signed in without access, the socket is denied', async () => {
    const { file } = await room(0);
    const nobody = await Device.open(server, file);
    expect(await nobody.next()).toEqual({ type: 'denied', reason: 'signed_out' });
    expect((await nobody.closed).code).toBe(4003);
    const kim = await signIn(server, 'kim@example.com');
    const stranger = await Device.open(server, file, kim);
    expect(await stranger.next()).toEqual({ type: 'denied', reason: 'no_access' });
    const missing = await Device.open(server, crypto.randomUUID(), kim);
    expect(await missing.next()).toEqual({ type: 'denied', reason: 'no_access' });
  });

  test('a socket from another site is refused', async () => {
    const { file } = await room(0);
    await expect(
      server.connect(`/api/files/${file}/socket`, { Cookie: sam, Origin: 'https://evil.test' }),
    ).rejects.toThrow(/403/);
  });

  test('a viewer receives changes and may not submit', async () => {
    const { file, devices } = await room(1);
    const [a] = devices as [Device];
    await post(
      server,
      `/api/files/${file}/invite`,
      { email: 'kim@example.com', role: 'view' },
      {
        Cookie: sam,
      },
    );
    const kim = await signIn(server, 'kim@example.com');
    const viewer = await Device.open(server, file, kim);
    expect((await viewer.hello(file)).joined.role).toBe('view');
    viewer.submit(viewer.envelope([setCell(0, 0, 'mine')]), 0);
    expect(await viewer.next()).toEqual({ type: 'denied', reason: 'view_only' });
    a.submit(a.envelope([setCell(0, 0, 'theirs')]), 0);
    expect((await viewer.expect('change')).placed.seq).toBe(1);
  });

  test('access changed while connected: told the new role, or denied and closed', async () => {
    const { file } = await room(0);
    await post(
      server,
      `/api/files/${file}/invite`,
      { email: 'kim@example.com', role: 'view' },
      {
        Cookie: sam,
      },
    );
    const kim = await signIn(server, 'kim@example.com');
    const device = await Device.open(server, file, kim);
    await device.hello(file);
    await post(
      server,
      `/api/files/${file}/access`,
      { email: 'kim@example.com', role: 'edit' },
      {
        Cookie: sam,
      },
    );
    expect(await device.expect('joined')).toMatchObject({ role: 'edit' });
    device.submit(device.envelope([setCell(0, 0, 'now I can')]), 0);
    expect(await device.expect('ack')).toMatchObject({ seq: 1 });
    await post(
      server,
      `/api/files/${file}/access`,
      { email: 'kim@example.com', role: null },
      {
        Cookie: sam,
      },
    );
    expect(await device.next()).toEqual({ type: 'denied', reason: 'no_access' });
    expect((await device.closed).code).toBe(4003);
  });

  test('the file deleted, its devices are denied', async () => {
    const { file, devices } = await room(1);
    const [a] = devices as [Device];
    await post(server, `/api/files/${file}/delete`, {}, { Cookie: sam });
    expect(await a.next()).toEqual({ type: 'denied', reason: 'no_access' });
  });
});

describe('hibernation', () => {
  test('put away and woken, a room goes on from its storage, its connections as they were', async () => {
    const { file, devices } = await room(2);
    const [a, b] = devices as [Device, Device];
    a.submit(a.envelope([{ type: 'addSheet', id: 'two', name: 'Two' }]), 0);
    await a.expect('ack');
    await b.expect('change');
    await server.hibernate(file);
    // The workbook is built again from the snapshot and the change: the sheet added is there.
    b.submit(b.envelope([setCell(0, 0, 'on two', 'two')]), 1);
    expect(await b.expect('ack')).toMatchObject({ seq: 2 });
    // A's connection kept who it is, and that it said hello: it is sent the change.
    const change = await a.expect('change');
    expect(change.placed).toMatchObject({
      seq: 2,
      envelope: { author: { name: 'sam@example.com' } },
    });
  });

  test(`a snapshot is kept every ${SNAPSHOT_CHANGES} changes, and a room woken builds from it`, async () => {
    // Enough devices that the changes fit in their bursts.
    const count = Math.ceil(SNAPSHOT_CHANGES / CHANGE_BURST) + 1;
    const { file, devices } = await room(count);
    let head = 0;
    for (const device of devices) {
      for (let i = 0; i < CHANGE_BURST - 1 && head < SNAPSHOT_CHANGES; i++) {
        device.submit(device.envelope([setCell(head, 0, `${head + 1}`)]), head);
        expect(await device.answer()).toMatchObject({ type: 'ack', seq: head + 1 });
        head++;
      }
    }
    expect(head).toBe(SNAPSHOT_CHANGES);
    const versions = (await (
      await server.fetch(`/api/files/${file}/versions`, { headers: { Cookie: sam } })
    ).json()) as { versions: { seq: number }[] };
    expect(versions.versions.map(({ seq }) => seq)).toEqual([SNAPSHOT_CHANGES, 0]);

    await server.hibernate(file);
    const last = devices.at(-1) as Device;
    last.submit(last.envelope([setCell(0, 1, '=SUM(A:A)')]), head);
    expect(await last.answer()).toMatchObject({ type: 'ack', seq: head + 1 });
    const fresh = await Device.open(server, file, sam);
    const { welcome } = await fresh.hello(file);
    expect(welcome.snapshot?.seq).toBe(SNAPSHOT_CHANGES);
    expect(welcome.changes.map(({ seq }) => seq)).toEqual([SNAPSHOT_CHANGES + 1]);
    using workbook = workbookOf(welcome);
    const sum = workbook.cells('sheet-1').find((cell) => cell.row === 0 && cell.col === 1);
    expect(sum?.value).toEqual({
      type: 'number',
      value: (SNAPSHOT_CHANGES * (SNAPSHOT_CHANGES + 1)) / 2,
    });
  });
});

describe('limits', () => {
  test('a change larger than a room takes is refused', async () => {
    const { devices } = await room(1);
    const [a] = devices as [Device];
    const big = a.envelope([setCell(0, 0, 'x'.repeat(MAX_CHANGE_BYTES))]);
    a.submit(big, 0);
    expect(await a.next()).toMatchObject({ type: 'refused', id: big.id, code: 'change_too_large' });
  });

  test('too many changes at once are refused, past the burst', async () => {
    const { devices } = await room(1);
    const [a] = devices as [Device];
    const sent = Array.from({ length: CHANGE_BURST * 2 }, (_, i) =>
      a.envelope([setCell(i, 0, `${i}`)]),
    );
    for (const envelope of sent) a.submit(envelope, 0);
    const answers = [];
    for (let i = 0; i < sent.length; i++) answers.push(await a.next());
    expect(answers[0]).toMatchObject({ type: 'ack', seq: 1 });
    expect(
      answers.filter((m) => m.type === 'refused' && m.code === 'too_many_changes').length,
    ).toBeGreaterThan(0);
  });

  test('a change that would make the workbook too large is refused, and not kept', async () => {
    // A workbook just under the limit: cells of the longest text a cell holds.
    const piece = 'y'.repeat(32_767);
    const pieces = Math.floor(MAX_WORKBOOK_BYTES / piece.length) - 20;
    const file = await upload(
      server,
      sam,
      workbookFile(...Array.from({ length: pieces }, () => piece)),
    );
    const a = await Device.open(server, file, sam);
    await a.hello(file);
    const growing = a.envelope(Array.from({ length: 30 }, (_, i) => setCell(pieces + i, 0, piece)));
    a.submit(growing, 0);
    expect(await a.next()).toMatchObject({ type: 'refused', code: 'workbook_too_large' });
    // Built again without it: a small change is placed at 1.
    a.submit(a.envelope([setCell(0, 1, 'small')]), 0);
    expect(await a.expect('ack')).toMatchObject({ seq: 1 });
    // A 10 MB workbook is uploaded, opened and built again: slower than a test's usual 5 s on CI.
  }, 60_000);
});

describe('for agents (the MCP endpoint, through RPC)', () => {
  test("the workbook now, and an agent's change placed at the head and sent to every device", async () => {
    const { file, devices } = await room(1, 'start');
    const [a] = devices as [Device];
    a.submit(a.envelope([setCell(1, 0, 'by Sam')]), 0);
    await a.expect('ack');
    const rpc = await server.room(file);
    const now = await rpc.snapshot();
    expect(now.seq).toBe(1);
    using workbook = Workbook.fromJson(now.file);
    expect(inputAt(workbook, 1, 0)).toBe('by Sam');

    const agent = offlineChange([setCell(2, 0, 'by Claude')]);
    agent.author = { id: 'agent:1', name: 'Claude, for Sam' };
    expect(await rpc.applyAsAgent(agent, 0)).toMatchObject({
      placed: false,
      code: 'stale',
    });
    expect(await rpc.head()).toBe(1);
    expect(await rpc.applyAsAgent(agent, now.seq)).toEqual({ placed: true, seq: 2 });
    const sent = await a.expect('change');
    expect(sent.placed).toEqual({ seq: 2, envelope: agent });
    // Sent again, it is where it was placed, even though the base is now stale.
    expect(await rpc.applyAsAgent(agent, now.seq)).toEqual({ placed: true, seq: 2 });
    const refused = await rpc.applyAsAgent(offlineChange([setCell(0, 0, 'x', 'nope')]), 2);
    expect(refused).toMatchObject({ placed: false, code: 'unknown_sheet' });
    expect(await rpc.head()).toBe(2);
  });

  test('a script replaces the word it read when someone types before it', async () => {
    using initial = Workbook.create();
    const sheet = 'memo';
    const paragraph = 'intro';
    initial.apply({ type: 'addTab', id: sheet, kind: 'doc', name: 'Memo' });
    initial.apply({
      type: 'setDoc',
      sheet,
      paragraphs: [{ id: paragraph, style: 'Normal', runs: [{ text: 'cat dog' }] }],
    });
    const id = await upload(server, sam, initial.toJson());
    const target = await server.room(id);
    const { file, seq } = await target.snapshot();
    using book = Workbook.fromJson(file);
    const script = scriptWorld([{ meta: metaOf(id, 'Notes'), book }]);
    await script.run(
      `const wb = await workbooks.open('${id}'); wb.doc('Memo').replace('dog', 'fox');`,
    );

    const device = await Device.open(server, id, sam);
    await device.hello(id);
    device.submit(
      device.envelope([{ type: 'insertText', sheet, paragraph, at: 0, text: 'X' }]),
      seq,
    );
    await device.expect('ack');
    const submitted = await submitScriptChange(
      {
        since: (base) => target.changesSince(base, 1000),
        submit: (envelope, base) => target.applyAsAgent(envelope, base),
      },
      offlineChange(script.ops(id)),
      seq,
      file,
    );
    expect(submitted).toEqual({ placed: true, seq: 2 });
    expect((await device.expect('change')).placed.seq).toBe(2);
    using result = Workbook.fromJson((await target.snapshot()).file);
    expect(bodyParagraphs(result.doc(sheet).blocks)[0]?.runs).toEqual([{ text: 'Xcat fox' }]);

    // Another device writes between fetching the missed changes and retrying. The retry
    // must still name the exact version it rebased onto.
    const second = await target.snapshot();
    const insert = () =>
      device.envelope([{ type: 'insertText', sheet, paragraph, at: 0, text: 'Y' }]);
    device.submit(insert(), second.seq);
    await device.expect('ack');
    const raced = await submitScriptChange(
      {
        async since(base) {
          const missed = await target.changesSince(base, 1000);
          device.submit(insert(), base + missed.length);
          await device.expect('ack');
          return missed;
        },
        submit: (envelope, base) => target.applyAsAgent(envelope, base),
      },
      offlineChange([{ type: 'insertText', sheet, paragraph, at: 8, text: '!' }]),
      second.seq,
      second.file,
    );
    expect(raced).toMatchObject({ placed: false, code: 'stale' });
    using latest = Workbook.fromJson((await target.snapshot()).file);
    expect(bodyParagraphs(latest.doc(sheet).blocks)[0]?.runs).toEqual([{ text: 'YYXcat fox' }]);
  });
});
