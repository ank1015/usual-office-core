// Files on the server and sharing them (src/files/routes.ts), over HTTP as the app uses them.

import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';

import { MAX_WORKBOOK_BYTES } from '../src/rooms/limits.ts';
import { change, Device, inputAt, setCell, upload, workbookFile, workbookOf } from './rooms.ts';
import { post, type Server, sessionOf, signIn, startServer } from './worker.ts';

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

async function body(response: Response): Promise<Record<string, unknown>> {
  return (await response.json()) as Record<string, unknown>;
}

function get(path: string, cookie?: string) {
  return server.fetch(path, cookie === undefined ? {} : { headers: { Cookie: cookie } });
}

type Listed = { id: string; name: string; role: string; owner: string };

async function listed(cookie: string): Promise<Listed[]> {
  const response = await get('/api/files', cookie);
  expect(response.status).toBe(200);
  return ((await body(response))['files'] as Listed[]) ?? [];
}

type Sharing = {
  owner: string;
  people: { email: string; role: string; pending: boolean }[];
  link?: { enabled: boolean; role: string } | null;
};

async function sharing(file: string, cookie = sam): Promise<Sharing> {
  return (await (await get(`/api/files/${file}/sharing`, cookie)).json()) as Sharing;
}

describe('files', () => {
  test('a workbook backed up is a file of its owner, its room starting from it', async () => {
    const changes = [change([setCell(1, 0, 'after')])];
    const response = await post(
      server,
      '/api/files',
      { name: ' Budget ', content: workbookFile('saved'), changes },
      { Cookie: sam },
    );
    expect(response.status).toBe(201);
    const { file } = (await body(response)) as { file: Listed & { createdAt: number } };
    expect(file).toMatchObject({ name: 'Budget', role: 'owner', owner: 'sam@example.com' });
    expect(await listed(sam)).toEqual([expect.objectContaining({ id: file.id, name: 'Budget' })]);

    // The room's first copy is the file with its changes applied.
    const socket = await Device.open(server, file.id, sam);
    using workbook = workbookOf((await socket.hello(file.id)).welcome);
    expect(inputAt(workbook, 0, 0)).toBe('saved');
    expect(inputAt(workbook, 1, 0)).toBe('after');
  });

  test('a file that does not open, or is too large, is not made', async () => {
    const broken = await post(server, '/api/files', { name: 'X', content: '{' }, { Cookie: sam });
    expect(broken.status).toBe(422);
    expect(await body(broken)).toMatchObject({ error: 'invalid_file' });
    const refusedChange = await post(
      server,
      '/api/files',
      {
        name: 'X',
        content: workbookFile(),
        changes: [change([setCell(0, 0, 'x', 'nope')])],
      },
      { Cookie: sam },
    );
    expect(refusedChange.status).toBe(422);
    const piece = 'z'.repeat(32_767);
    const large = workbookFile(
      ...Array.from({ length: Math.ceil(MAX_WORKBOOK_BYTES / piece.length) + 1 }, () => piece),
    );
    const tooLarge = await post(
      server,
      '/api/files',
      { name: 'X', content: large },
      { Cookie: sam },
    );
    expect(tooLarge.status).toBe(413);
    expect(await listed(sam)).toEqual([]);
    // A 10 MB workbook is sent and opened: slower than a test's usual 5 s on CI.
  }, 60_000);

  test('signed out, no file is listed or made; nor from another site', async () => {
    expect((await get('/api/files')).status).toBe(401);
    const made = await post(server, '/api/files', { name: 'X', content: workbookFile() });
    expect(made.status).toBe(401);
    const elsewhere = await post(
      server,
      '/api/files',
      { name: 'X', content: workbookFile() },
      { Cookie: sam, Origin: 'https://evil.test' },
    );
    expect(elsewhere.status).toBe(403);
  });

  test('its metadata, renamed by its owner or an editor, not a viewer', async () => {
    const file = await upload(server, sam);
    const meta = await body(await get(`/api/files/${file}`, sam));
    expect(meta['file']).toMatchObject({ id: file, name: 'Book', role: 'owner' });

    const renamed = await post(
      server,
      `/api/files/${file}/rename`,
      { name: 'Plan' },
      { Cookie: sam },
    );
    expect(await body(renamed)).toMatchObject({ file: { name: 'Plan' } });
    expect(
      (await post(server, `/api/files/${file}/rename`, { name: '  ' }, { Cookie: sam })).status,
    ).toBe(400);

    await post(
      server,
      `/api/files/${file}/invite`,
      { email: 'kim@example.com', role: 'view' },
      {
        Cookie: sam,
      },
    );
    const kim = await signIn(server, 'kim@example.com');
    const byViewer = await post(
      server,
      `/api/files/${file}/rename`,
      { name: 'Mine' },
      { Cookie: kim },
    );
    expect(byViewer.status).toBe(403);
    await post(
      server,
      `/api/files/${file}/access`,
      { email: 'kim@example.com', role: 'edit' },
      {
        Cookie: sam,
      },
    );
    const byEditor = await post(
      server,
      `/api/files/${file}/rename`,
      { name: 'Ours' },
      { Cookie: kim },
    );
    expect(byEditor.status).toBe(200);
  });

  test('another account is told there is no such file', async () => {
    const file = await upload(server, sam);
    const kim = await signIn(server, 'kim@example.com');
    for (const path of ['', '/versions', '/sharing']) {
      expect((await get(`/api/files/${file}${path}`, kim)).status).toBe(404);
    }
    expect((await post(server, `/api/files/${file}/delete`, {}, { Cookie: kim })).status).toBe(404);
    expect((await get(`/api/files/${crypto.randomUUID()}`, sam)).status).toBe(404);
  });

  test('deleted by its owner, it is gone, with its room; an editor may not', async () => {
    const file = await upload(server, sam);
    await post(
      server,
      `/api/files/${file}/invite`,
      { email: 'kim@example.com', role: 'edit' },
      {
        Cookie: sam,
      },
    );
    const kim = await signIn(server, 'kim@example.com');
    expect((await post(server, `/api/files/${file}/delete`, {}, { Cookie: kim })).status).toBe(403);
    expect((await post(server, `/api/files/${file}/delete`, {}, { Cookie: sam })).status).toBe(200);
    expect(await listed(sam)).toEqual([]);
    expect(await listed(kim)).toEqual([]);
    expect(await server.db.prepare('SELECT COUNT(*) AS n FROM file_access').first('n')).toBe(0);
    const device = await Device.open(server, file, sam);
    expect(await device.next()).toEqual({ type: 'denied', reason: 'no_access' });
  });

  test('its versions are the copies its room kept, each readable', async () => {
    const file = await upload(server, sam, workbookFile('first'));
    const response = await body(await get(`/api/files/${file}/versions`, sam));
    const versions = response['versions'] as { seq: number; at: number; size: number }[];
    expect(versions).toEqual([{ seq: 0, at: expect.any(Number), size: expect.any(Number) }]);
    const one = await body(await get(`/api/files/${file}/versions/0`, sam));
    expect(one['version']).toMatchObject({ seq: 0, file: expect.stringContaining('first') });
    expect((await get(`/api/files/${file}/versions/9`, sam)).status).toBe(404);
  });
});

describe('sharing', () => {
  test('invited by email, an account sees the file among its own, with its role', async () => {
    const file = await upload(server, sam);
    const kim = await signIn(server, 'kim@example.com');
    const invited = await post(
      server,
      `/api/files/${file}/invite`,
      { email: ' Kim@Example.com ', role: 'edit' },
      { Cookie: sam },
    );
    expect(await body(invited)).toMatchObject({
      owner: 'sam@example.com',
      people: [{ email: 'kim@example.com', role: 'edit', pending: false }],
      link: null,
    });
    expect(await listed(kim)).toEqual([
      expect.objectContaining({ id: file, role: 'edit', owner: 'sam@example.com' }),
    ]);
    // Those with access see who else has it, not the link.
    expect(await sharing(file, kim)).toEqual({
      owner: 'sam@example.com',
      people: [{ email: 'kim@example.com', role: 'edit', pending: false }],
    });
  });

  test('an address with no account waits for one: signed in, it has the file', async () => {
    const file = await upload(server, sam);
    await post(
      server,
      `/api/files/${file}/invite`,
      { email: 'new@example.com', role: 'view' },
      {
        Cookie: sam,
      },
    );
    expect((await sharing(file)).people).toEqual([
      { email: 'new@example.com', role: 'view', pending: true },
    ]);
    const fresh = await signIn(server, 'new@example.com');
    expect(await listed(fresh)).toEqual([expect.objectContaining({ id: file, role: 'view' })]);
    expect((await sharing(file)).people).toEqual([
      { email: 'new@example.com', role: 'view', pending: false },
    ]);
  });

  test('only the owner shares, and not with themselves', async () => {
    const file = await upload(server, sam);
    await post(
      server,
      `/api/files/${file}/invite`,
      { email: 'kim@example.com', role: 'edit' },
      {
        Cookie: sam,
      },
    );
    const kim = await signIn(server, 'kim@example.com');
    const byEditor = await post(
      server,
      `/api/files/${file}/invite`,
      { email: 'lee@example.com', role: 'edit' },
      { Cookie: kim },
    );
    expect(byEditor.status).toBe(403);
    const self = await post(
      server,
      `/api/files/${file}/invite`,
      { email: 'sam@example.com', role: 'edit' },
      {
        Cookie: sam,
      },
    );
    expect(await body(self)).toEqual({ error: 'invalid_email' });
    const badRole = await post(
      server,
      `/api/files/${file}/invite`,
      { email: 'lee@example.com', role: 'owner' },
      {
        Cookie: sam,
      },
    );
    expect(await body(badRole)).toEqual({ error: 'invalid_role' });
  });

  test('access changed and removed, for an account and for an invitation', async () => {
    const file = await upload(server, sam);
    const kim = await signIn(server, 'kim@example.com');
    for (const email of ['kim@example.com', 'new@example.com']) {
      await post(server, `/api/files/${file}/invite`, { email, role: 'edit' }, { Cookie: sam });
      await post(server, `/api/files/${file}/access`, { email, role: 'view' }, { Cookie: sam });
    }
    expect((await sharing(file)).people.map((p) => p.role)).toEqual(['view', 'view']);
    for (const email of ['kim@example.com', 'new@example.com']) {
      await post(server, `/api/files/${file}/access`, { email, role: null }, { Cookie: sam });
    }
    expect((await sharing(file)).people).toEqual([]);
    expect(await listed(kim)).toEqual([]);
  });
});

/** Turns the file's link on with `role`: its path, as the owner is shown it. */
async function linkOn(file: string, role: 'view' | 'edit'): Promise<string> {
  const response = await post(
    server,
    `/api/files/${file}/link`,
    { enabled: true, role },
    {
      Cookie: sam,
    },
  );
  const answer = await body(response);
  expect(answer['path']).toMatch(/^\/#\/link\/[\w-]{43}$/);
  return answer['path'] as string;
}

const tokenOf = (path: string) => path.replace('/#/link/', '');

function open(token: string, name = 'Alex', headers: HeadersInit = {}) {
  return post(server, '/api/links/open', { token, name }, headers);
}

describe('links', () => {
  test('off until the owner turns it on; its token kept only as a hash', async () => {
    const file = await upload(server, sam);
    expect((await sharing(file)).link).toBeNull();
    const path = await linkOn(file, 'view');
    expect((await sharing(file)).link).toEqual({ enabled: true, role: 'view' });
    const kept = await server.db
      .prepare('SELECT token_hash FROM links')
      .first<string>('token_hash');
    expect(kept).toMatch(/^[0-9a-f]{64}$/);
    expect(kept).not.toContain(tokenOf(path));
    // Turned on again, it is the same link: no address is given.
    const again = await post(
      server,
      `/api/files/${file}/link`,
      { enabled: true, role: 'edit' },
      {
        Cookie: sam,
      },
    );
    expect(await body(again)).not.toHaveProperty('path');
  });

  test("opened without an account under a typed name: a guest with the link's role", async () => {
    const file = await upload(server, sam, workbookFile('shared'));
    const token = tokenOf(await linkOn(file, 'edit'));
    const opened = await open(token, '  Alex  ');
    expect(opened.status).toBe(200);
    const answer = await body(opened);
    expect(answer).toEqual({
      file: { id: file, name: 'Book' },
      role: 'edit',
      author: { id: expect.stringMatching(/^guest:/), name: 'Alex' },
    });
    const guest = sessionOf(opened);
    expect(guest).toMatch(new RegExp(`^__Host-guest-${file}=`));
    expect(opened.headers.get('Set-Cookie')).toContain('HttpOnly');

    const device = await Device.open(server, file, guest);
    const { joined, welcome } = await device.hello(file);
    expect(joined).toEqual({ type: 'joined', author: answer['author'], role: 'edit' });
    using workbook = workbookOf(welcome);
    expect(inputAt(workbook, 0, 0)).toBe('shared');
    const edit = device.envelope([setCell(1, 0, 'by Alex')]);
    device.submit(edit, 0);
    expect(await device.next()).toEqual({ type: 'ack', id: edit.id, seq: 1 });
    // Credited to the name typed.
    const owner = await Device.open(server, file, sam);
    const placed = (await owner.hello(file)).welcome.changes[0];
    expect(placed?.envelope.author).toEqual(answer['author']);
  });

  test('a view link only shows; a name is needed; a wrong token opens nothing', async () => {
    const file = await upload(server, sam);
    const token = tokenOf(await linkOn(file, 'view'));
    expect(await body(await open(token, ' '))).toEqual({ error: 'invalid_name' });
    expect((await open('not-a-token')).status).toBe(404);
    const guest = sessionOf(await open(token));
    const device = await Device.open(server, file, guest);
    expect((await device.hello(file)).joined.role).toBe('view');
    device.submit(device.envelope([setCell(0, 0, 'no')]), 0);
    expect(await device.next()).toEqual({ type: 'denied', reason: 'view_only' });
  });

  test('turned off, it opens nothing and its guests are denied; on again, it works', async () => {
    const file = await upload(server, sam);
    const token = tokenOf(await linkOn(file, 'edit'));
    const guest = sessionOf(await open(token));
    const device = await Device.open(server, file, guest);
    await device.hello(file);
    await post(
      server,
      `/api/files/${file}/link`,
      { enabled: false, role: 'edit' },
      { Cookie: sam },
    );
    expect(await device.next()).toEqual({ type: 'denied', reason: 'no_access' });
    expect((await open(token)).status).toBe(404);
    const again = await Device.open(server, file, guest);
    expect(await again.next()).toEqual({ type: 'denied', reason: 'no_access' });

    await post(server, `/api/files/${file}/link`, { enabled: true, role: 'view' }, { Cookie: sam });
    expect((await open(token)).status).toBe(200);
    const back = await Device.open(server, file, guest);
    expect((await back.hello(file)).joined.role).toBe('view');
  });

  test('its role changed while a guest is connected, the guest is told', async () => {
    const file = await upload(server, sam);
    const token = tokenOf(await linkOn(file, 'view'));
    const device = await Device.open(server, file, sessionOf(await open(token)));
    await device.hello(file);
    await post(server, `/api/files/${file}/link`, { enabled: true, role: 'edit' }, { Cookie: sam });
    expect(await device.expect('joined')).toMatchObject({ role: 'edit' });
  });

  test('another token to copy works as the first; revoked, every one stops', async () => {
    const file = await upload(server, sam);
    const first = tokenOf(await linkOn(file, 'edit'));
    const another = await body(
      await post(server, `/api/files/${file}/link/token`, {}, { Cookie: sam }),
    );
    const second = tokenOf(another['path'] as string);
    expect(second).not.toBe(first);
    expect((await open(second)).status).toBe(200);
    const guest = sessionOf(await open(first));
    const device = await Device.open(server, file, guest);
    await device.hello(file);

    const revoked = await post(server, `/api/files/${file}/link/revoke`, {}, { Cookie: sam });
    expect(await body(revoked)).toMatchObject({ link: null });
    expect(await device.next()).toEqual({ type: 'denied', reason: 'no_access' });
    expect((await open(first)).status).toBe(404);
    expect((await open(second)).status).toBe(404);
    expect(await server.db.prepare('SELECT COUNT(*) AS n FROM guests').first('n')).toBe(0);
    // Turned on again, it is a new link.
    expect(tokenOf(await linkOn(file, 'view'))).not.toBe(first);
  });

  test('only the owner sets the link', async () => {
    const file = await upload(server, sam);
    await post(
      server,
      `/api/files/${file}/invite`,
      { email: 'kim@example.com', role: 'edit' },
      {
        Cookie: sam,
      },
    );
    const kim = await signIn(server, 'kim@example.com');
    for (const path of ['link', 'link/token', 'link/revoke']) {
      const response = await post(
        server,
        `/api/files/${file}/${path}`,
        { enabled: true, role: 'edit' },
        {
          Cookie: kim,
        },
      );
      expect(response.status).toBe(403);
    }
  });
});
