// Which agents are Claude's and ChatGPT's for sure (decision 0019): those whose code goes back to
// claude.ai or chatgpt.com. They are marked so in the history and in their presence; any other
// agent, whatever it calls itself, is not.

import type { HistoryPage } from '@usual-office/core/history';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';

import { brandOf } from '../src/oauth/brand.ts';
import { connect, makeFile, mcpClient, script } from './agents.ts';
import { Device } from './rooms.ts';
import { AGENT_ORIGIN, type Server, signIn, startServer } from './worker.ts';

const CLAUDE = 'https://claude.ai/api/mcp/auth_callback';
const CHATGPT = 'https://chatgpt.com/connector_platform_oauth_redirect';

describe('whose an agent is', () => {
  test("Claude's and ChatGPT's are those whose code goes back to their sites", () => {
    expect(brandOf(CLAUDE)).toBe('claude');
    expect(brandOf('https://app.claude.ai/callback')).toBe('claude');
    expect(brandOf(CHATGPT)).toBe('chatgpt');
    expect(brandOf('https://platform.openai.com/oauth/callback')).toBe('chatgpt');
  });

  test('any other, however close, is neither', () => {
    for (const uri of [
      'http://claude.ai/api/mcp/auth_callback',
      'https://claude.ai:8443/callback',
      'https://claude.ai.example.com/callback',
      'https://notclaude.ai/callback',
      'https://user@claude.ai/callback',
      'https://chatgpt.com.evil.test/callback',
      'http://127.0.0.1:33418/callback',
      'claude.ai',
      '',
    ]) {
      expect(brandOf(uri), uri).toBeUndefined();
    }
  });
});

let server: Server;
beforeAll(async () => {
  server = await startServer({ origin: AGENT_ORIGIN, memoryWorkbooks: false });
});
afterAll(() => server.dispose());

let n = 0;
const address = (name: string) => `${name}-${++n}@example.com`;
let email: string;
let sam: string;
beforeEach(async () => {
  await server.reset();
  email = address('sam');
  sam = await signIn(server, email);
});

async function brandRows() {
  const { results } = await server.db
    .prepare('SELECT client_name, brand FROM agent_connections ORDER BY created_at')
    .all<{ client_name: string; brand: string | null }>();
  return results;
}

describe('connections', () => {
  test('Allow marks an agent by where its code goes, not by what it calls itself', async () => {
    await connect(server, email, 'Claude', CLAUDE);
    await connect(server, email, 'ChatGPT', CHATGPT);
    // Named Claude, its code going anywhere else: not Claude's.
    await connect(server, email, 'Claude');
    expect(await brandRows()).toEqual([
      { client_name: 'Claude', brand: 'claude' },
      { client_name: 'ChatGPT', brand: 'chatgpt' },
      { client_name: 'Claude', brand: null },
    ]);
  });
});

describe('history and presence', () => {
  test("Claude's changes and cursor are marked Claude's; another calling itself Claude's are not", async () => {
    const claude = await mcpClient(
      server,
      (await connect(server, email, 'Claude', CLAUDE)).tokens.access_token,
    );
    const file = await makeFile(claude, 'Budget');
    const device = await Device.open(server, file, sam);
    await device.hello(file);
    await device.presence('peers');

    const write = (cell: string, value: string) =>
      `(await workbooks.open(${JSON.stringify(file)})).range('Sheet1!${cell}').setValues([[${JSON.stringify(value)}]]);`;
    await script(claude, write('A1', 'real'));
    // Where it opened the file, then where it wrote.
    for (const activity of ['read', 'write']) {
      expect((await device.presence('peer')).peer).toMatchObject({
        kind: 'agent',
        brand: 'claude',
        activity,
      });
    }

    const other = await mcpClient(
      server,
      (await connect(server, email, 'Claude')).tokens.access_token,
    );
    await script(other, write('A2', 'named so'));
    for (let i = 0; i < 2; i++) {
      const { peer } = await device.presence('peer');
      expect(peer.kind).toBe('agent');
      expect(peer.brand).toBeUndefined();
    }

    const response = await server.fetch(`/api/files/${file}/history`, { headers: { Cookie: sam } });
    const page = (await response.json()) as HistoryPage;
    const byName = page.entries.map((entry) => [entry.author.name, entry.brand]);
    expect(byName).toEqual([
      [`Claude (for ${email})`, undefined],
      [`Claude (for ${email})`, 'claude'],
    ]);
    device.close();
  });
});
