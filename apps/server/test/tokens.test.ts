// Agent tokens (decision 0032): a token a signed-in person makes, which any MCP client sends as
// its bearer token and which acts for them, as an agent they connected with OAuth does.

import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';

import { connect, makeFile, mcpClient, script } from './agents.ts';
import { AGENT_ORIGIN, post, type Server, signIn, startServer } from './worker.ts';

let server: Server;
beforeAll(async () => {
  server = await startServer({ origin: AGENT_ORIGIN });
});
afterAll(() => server.dispose());

let session: string;
beforeEach(async () => {
  await server.reset();
  session = await signIn(server, 'sam@example.com');
});

type Made = { agent: Record<string, unknown>; token: string; endpoint: string };

async function makeToken(on: Server, cookie: string, name?: string): Promise<Made> {
  const response = await post(on, '/api/agents/tokens/create', name === undefined ? {} : { name }, {
    Cookie: cookie,
  });
  expect(response.status).toBe(201);
  return (await response.json()) as Made;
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

describe('making them', () => {
  test('is given once, with the endpoint; only its hash is kept', async () => {
    const made = await makeToken(server, session, '  Build bot ');
    expect(made.token).toMatch(/^uot_[A-Za-z0-9_-]{43}$/);
    expect(made.endpoint).toBe(`${AGENT_ORIGIN}/mcp`);
    expect(made.agent).toEqual({
      id: expect.any(String),
      name: 'Build bot',
      kind: 'token',
      connectedAt: expect.any(Number),
      lastUsedAt: null,
    });
    const kept = await server.db
      .prepare('SELECT token_hash FROM agent_connections')
      .first<string>('token_hash');
    expect(kept).toMatch(/^[0-9a-f]{64}$/);
    expect(kept).not.toContain(made.token);
  });

  test('is listed with the agents connected with OAuth, each saying which it is', async () => {
    const oauth = await connect(server, 'sam@example.com', 'Claude');
    await makeToken(server, oauth.session, 'Build bot');
    const response = await server.fetch('/api/agents', { headers: { Cookie: oauth.session } });
    const { agents } = (await response.json()) as { agents: { name: string; kind: string }[] };
    expect(agents.map(({ name, kind }) => [name, kind])).toEqual([
      ['Build bot', 'token'],
      ['Claude', 'oauth'],
    ]);
  });

  test('named nothing, it is "Agent"; a name past 100 characters is refused', async () => {
    expect((await makeToken(server, session)).agent['name']).toBe('Agent');
    const long = await post(
      server,
      '/api/agents/tokens/create',
      { name: 'x'.repeat(101) },
      { Cookie: session },
    );
    expect(long.status).toBe(400);
  });

  test('needs a signed-in person', async () => {
    const response = await post(server, '/api/agents/tokens/create', { name: 'Bot' });
    expect(response.status).toBe(401);
  });
});

describe('using them', () => {
  test("reaches the person's files, makes files, and its changes are credited to it", async () => {
    const { agent, token } = await makeToken(server, session, 'Build bot');
    const bot = await mcpClient(server, token);
    const file = await makeFile(bot, 'Budget', [['Rent', 1200]]);
    const { result } = await script(
      bot,
      'return (await workbooks.list()).map((f) => [f.name, f.access]);',
    );
    expect(result).toEqual([['Budget', 'edit']]);
    const response = await server.fetch(`/mcp/memory/changes?file=${file}`);
    const { changes } = (await response.json()) as { changes: { author: unknown }[] };
    expect(changes.at(-1)).toMatchObject({
      author: { id: `agent:${String(agent['id'])}`, name: 'Build bot (for sam@example.com)' },
    });
    const list = await server.fetch('/api/agents', { headers: { Cookie: session } });
    const [shown] = ((await list.json()) as { agents: { lastUsedAt: number | null }[] }).agents;
    expect(shown?.lastUsedAt).toEqual(expect.any(Number));
  });

  test('revoked, it is refused at once', async () => {
    const { agent, token } = await makeToken(server, session);
    expect((await mcpPost(token)).status).toBe(200);
    const revoked = await post(
      server,
      '/api/agents/revoke',
      { id: agent['id'] },
      { Cookie: session },
    );
    expect(await revoked.json()).toEqual({ ok: true });
    expect((await mcpPost(token)).status).toBe(401);
    const after = await server.fetch('/api/agents', { headers: { Cookie: session } });
    expect(await after.json()).toEqual({ agents: [] });
  });

  test('a token no one made is refused', async () => {
    expect((await mcpPost(`uot_${'A'.repeat(43)}`)).status).toBe(401);
  });

  test('works before OAuth is set up (no KV)', async () => {
    const bare = await startServer({ origin: AGENT_ORIGIN, oauth: false });
    try {
      const sam = await signIn(bare, 'sam@example.com');
      const { token } = await makeToken(bare, sam);
      const bot = await mcpClient(bare, token);
      expect((await script(bot, 'return (await workbooks.list()).length;')).result).toBe(0);
    } finally {
      await bare.dispose();
    }
  });
});
