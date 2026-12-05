// Agent links: a token for one file that any MCP client sends as its bearer token, made and
// stopped by the file's owner.

import type { Client } from '@modelcontextprotocol/client';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';

import { agentLink, connect, makeFile, mcpClient, script, scriptError } from './agents.ts';
import { AGENT_ORIGIN, post, type Server, signIn, startServer } from './worker.ts';

let server: Server;
beforeAll(async () => {
  server = await startServer({ origin: AGENT_ORIGIN });
});
afterAll(() => server.dispose());

let owner: Client;
let session: string;
let file: string;
let other: string;
beforeEach(async () => {
  await server.reset();
  const sam = await connect(server, 'sam@example.com');
  session = sam.session;
  owner = await mcpClient(server, sam.tokens.access_token);
  file = await makeFile(owner, 'Budget', [['Rent', 1200]]);
  other = await makeFile(owner, 'Other');
});

/** A range's values, as a script of the agent's reads them. */
async function values(agent: Client, address: string): Promise<unknown> {
  const { result } = await script(
    agent,
    `return (await workbooks.open(${JSON.stringify(file)})).range(${JSON.stringify(address)}).values;`,
  );
  return result;
}

function mcpPost(bearer: string): Promise<Response> {
  return server.fetch('/mcp', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
      Authorization: `Bearer ${bearer}`,
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }),
  });
}

describe('making and stopping them', () => {
  test('the owner makes one: its token is given once, and only its hash is kept', async () => {
    const response = await post(
      server,
      '/api/agent-links/create',
      { file, role: 'edit', label: 'Claude' },
      { Cookie: session },
    );
    expect(response.status).toBe(201);
    const body = (await response.json()) as {
      link: Record<string, unknown>;
      token: string;
      endpoint: string;
    };
    expect(body.token).toMatch(/^uoa_[A-Za-z0-9_-]{43}$/);
    expect(body.endpoint).toBe(`${AGENT_ORIGIN}/mcp`);
    expect(body.link).toEqual({
      id: expect.any(String),
      role: 'edit',
      label: 'Claude',
      createdAt: expect.any(Number),
      lastUsedAt: null,
    });
    const kept = await server.db
      .prepare('SELECT token_hash FROM agent_links')
      .first<string>('token_hash');
    expect(kept).toMatch(/^[0-9a-f]{64}$/);
    expect(kept).not.toContain(body.token);
    const list = await server.fetch(`/api/agent-links?file=${file}`, {
      headers: { Cookie: session },
    });
    expect(await list.json()).toEqual({ links: [body.link] });
  });

  test('only the owner may make, list or stop one; asking wrongly is refused', async () => {
    const kim = await signIn(server, 'kim@example.com');
    const asKim = await post(
      server,
      '/api/agent-links/create',
      { file, role: 'view' },
      { Cookie: kim },
    );
    expect(asKim.status).toBe(404);
    expect(
      (await server.fetch(`/api/agent-links?file=${file}`, { headers: { Cookie: kim } })).status,
    ).toBe(404);
    expect((await post(server, '/api/agent-links/create', { file, role: 'view' })).status).toBe(
      401,
    );
    const bad = await post(
      server,
      '/api/agent-links/create',
      { file, role: 'own' },
      { Cookie: session },
    );
    expect(bad.status).toBe(400);
    const { id } = await agentLink(server, session, file, 'view');
    expect((await post(server, '/api/agent-links/revoke', { id }, { Cookie: kim })).status).toBe(
      404,
    );
    expect(await server.db.prepare('SELECT COUNT(*) AS n FROM agent_links').first('n')).toBe(1);
  });

  test('stopped, its token is refused at once', async () => {
    const { id, token } = await agentLink(server, session, file, 'edit');
    expect((await mcpPost(token)).status).toBe(200);
    const revoked = await post(server, '/api/agent-links/revoke', { id }, { Cookie: session });
    expect(await revoked.json()).toEqual({ ok: true });
    expect((await mcpPost(token)).status).toBe(401);
    expect((await mcpPost(`${token}x`)).status).toBe(401);
  });

  test('a link goes with its file', async () => {
    const { token } = await agentLink(server, session, file, 'edit');
    await server.db.prepare('DELETE FROM files WHERE id = ?1').bind(file).run();
    expect((await mcpPost(token)).status).toBe(401);
  });
});

describe('an agent with a link', () => {
  test('sees only its file, and cannot make files', async () => {
    const link = await mcpClient(server, (await agentLink(server, session, file, 'edit')).token);
    expect(await script(link, 'return await workbooks.list();')).toEqual({
      result: [
        {
          id: file,
          name: 'Budget',
          link: `${AGENT_ORIGIN}/#/sheet/${file}`,
          changed: expect.any(String),
          tabs: [{ name: 'Sheet1', kind: 'sheet' }],
          access: 'edit',
        },
      ],
    });
    expect(
      (await scriptError(link, `await workbooks.open(${JSON.stringify(other)});`)).error?.message,
    ).toContain(`There is no file "${other}"`);
    expect(
      (await scriptError(link, "await workbooks.create({ name: 'More' });")).error?.message,
    ).toContain('This agent has a link to one file: it cannot make files.');
  });

  test('to edit, changes the file, credited to the link for its owner', async () => {
    const { id, token } = await agentLink(server, session, file, 'edit', 'Report bot');
    const link = await mcpClient(server, token);
    const { workbooks } = await script(
      link,
      `(await workbooks.open(${JSON.stringify(file)})).range('Sheet1!B1').setValues([[1300]]);`,
    );
    expect(workbooks?.[0]?.change).toEqual({ placed: true, version: 2 });
    expect(await values(owner, 'Sheet1!A1:B1')).toEqual([['Rent', 1300]]);
    const response = await server.fetch(`/mcp/memory/changes?file=${file}`);
    const { changes } = (await response.json()) as {
      changes: { author: unknown; count: number }[];
    };
    expect(changes.at(-1)).toMatchObject({
      author: { id: `link:${id}`, name: 'Report bot (for sam@example.com)' },
      count: 0,
    });
  });

  test('to view, reads it, and every change is refused, saying why', async () => {
    const link = await mcpClient(server, (await agentLink(server, session, file, 'view')).token);
    expect(await values(link, 'Sheet1!A1:B1')).toEqual([['Rent', 1200]]);
    const message = 'Error: You may only view "Budget": it cannot be changed.';
    const open = `const wb = await workbooks.open(${JSON.stringify(file)});\n`;
    expect(
      (await scriptError(link, `${open}wb.range('Sheet1!B1').setValues([[0]]);`)).error,
    ).toEqual({ message, line: 2 });
    const op = "{ type: 'setCell', sheet: wb.sheet('Sheet1').id, row: 0, col: 1, input: '0' }";
    expect((await scriptError(link, `${open}wb.ops([${op}]);`)).error?.message).toBe(message);
    expect(await values(owner, 'Sheet1!B1')).toEqual([[1200]]);
  });

  test('works before OAuth is set up (no KV)', async () => {
    const bare = await startServer({ origin: AGENT_ORIGIN, oauth: false });
    try {
      const sam = await signIn(bare, 'sam@example.com');
      const id = crypto.randomUUID();
      const account = await bare.db.prepare('SELECT id FROM accounts').first<string>('id');
      await bare.db
        .prepare(
          "INSERT INTO files (id, owner_id, name, created_at, updated_at) VALUES (?1, ?2, 'Mine', 0, 0)",
        )
        .bind(id, account)
        .run();
      const link = await mcpClient(bare, (await agentLink(bare, sam, id, 'edit')).token);
      expect(await script(link, 'return await workbooks.list();')).toMatchObject({
        result: [{ id, name: 'Mine' }],
      });
    } finally {
      await bare.dispose();
    }
  });
});
