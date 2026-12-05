// Preview links (`page.preview()` in a script, src/mcp/run.ts): a key good for an hour, for one
// page, kept as a hash with the agent that made it, and `GET /api/render/:key`, which gives the
// workbook as it is now for as long as that agent may still open the file. On workbooks in
// memory; the view itself, in a real browser, is apps/server/e2e/render.spec.ts's.

import type { Client } from '@modelcontextprotocol/client';
import { Workbook } from '@usual-office/core';
import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest';

import { agentLink, connect, makeFile, mcpClient, script, scriptError } from './agents.ts';
import { AGENT_ORIGIN, post, type Server, startServer } from './worker.ts';

const HOUR = 60 * 60_000;
const HTML = '<h1>Revenue <span id="revenue"></span></h1>';

/** Adds a page to a file, by a script: its ID. */
async function addPage(agent: Client, file: string, name: string, html: string): Promise<string> {
  const { result } = await script(
    agent,
    `const wb = await workbooks.open(${JSON.stringify(file)});
     return wb.addPage(${JSON.stringify(name)}, { html: ${JSON.stringify(html)} }).id;`,
  );
  return result as string;
}

/** A preview link to a page of a file, made by a script. */
async function preview(
  agent: Client,
  file: string,
  page: string,
): Promise<{ url: string; expires: string }> {
  const { result } = await script(
    agent,
    `const wb = await workbooks.open(${JSON.stringify(file)});
     return await wb.page(${JSON.stringify(page)}).preview();`,
  );
  return result as { url: string; expires: string };
}

/** The key in a preview link. */
function keyOf(url: string): string {
  const match = /^http:\/\/localhost\/#\/render\/([A-Za-z0-9_-]{43})$/.exec(url);
  if (match?.[1] === undefined) throw new Error(`Not a preview link: ${url}`);
  return match[1];
}

/** What the render view reads with a key: the status, and the body when it is 200. */
async function load(server: Server, key: string) {
  const response = await server.fetch(`/api/render/${key}`);
  return {
    status: response.status,
    body: (await response.json()) as { page?: string; version?: number; file?: string },
  };
}

let server: Server;
beforeAll(async () => {
  server = await startServer({ origin: AGENT_ORIGIN });
});
afterAll(() => server.dispose());

let agent: Client;
let session: string;
let file: string;
let page: string;
beforeEach(async () => {
  await server.reset();
  const connected = await connect(server, 'sam@example.com', 'Claude');
  session = connected.session;
  agent = await mcpClient(server, connected.tokens.access_token);
  file = await makeFile(agent, 'Budget', [['Revenue', 1200]]);
  page = await addPage(agent, file, 'Summary', HTML);
});

test("a script's preview is a link to the page on the address the agent reached, for an hour", async () => {
  const before = Date.now();
  const { url, expires } = await preview(agent, file, 'Summary');
  const key = keyOf(url);
  expect(new Date(expires).toISOString()).toBe(expires);
  const ends = Date.parse(expires);
  expect(ends).toBeGreaterThanOrEqual(before + HOUR);
  expect(ends).toBeLessThanOrEqual(Date.now() + HOUR);
  // Only its hash is kept, with the file, the page, when it ends, and the agent that made it.
  const rows = await server.db
    .prepare('SELECT key_hash, file_id, page_id, expires_at, actor FROM render_keys')
    .all<{
      key_hash: string;
      file_id: string;
      page_id: string;
      expires_at: number;
      actor: string;
    }>();
  const connection = await server.db.prepare('SELECT id FROM agent_connections').first('id');
  expect(rows.results).toEqual([
    {
      key_hash: expect.stringMatching(/^[0-9a-f]{64}$/),
      file_id: file,
      page_id: page,
      expires_at: ends,
      actor: `agent:${String(connection)}`,
    },
  ]);
  expect(rows.results[0]?.key_hash).not.toContain(key);
});

test("its key opens the page's workbook as it is at each load, with no account", async () => {
  const key = keyOf((await preview(agent, file, 'Summary')).url);
  const response = await server.fetch(`/api/render/${key}`);
  expect(response.status).toBe(200);
  expect(response.headers.get('Cache-Control')).toBe('no-store');
  const body = (await response.json()) as { page: string; version: number; file: string };
  expect(body.page).toBe(page);
  {
    using workbook = Workbook.fromJson(body.file);
    expect(workbook.page(page).html).toContain('id="revenue"');
    expect(workbook.cells(workbook.sheets()[0]?.id ?? '')).toContainEqual(
      expect.objectContaining({ row: 0, col: 1, input: '1200' }),
    );
  }
  // Changed after the link was made: the next load shows the change.
  await script(
    agent,
    `const wb = await workbooks.open(${JSON.stringify(file)});
     wb.range('Sheet1!B1').setValues(1500);`,
  );
  const later = await load(server, key);
  expect(later.body.version).toBe(body.version + 1);
  using workbook = Workbook.fromJson(later.body.file ?? '');
  expect(workbook.cells(workbook.sheets()[0]?.id ?? '')).toContainEqual(
    expect.objectContaining({ row: 0, col: 1, input: '1500' }),
  );
});

test('a page added in the same script is previewed, and shown once the script has ended', async () => {
  const { result } = await script(
    agent,
    `const wb = await workbooks.open(${JSON.stringify(file)});
     const made = wb.addPage('Chart', { html: '<p>New</p>' });
     return { id: made.id, ...(await made.preview()) };`,
  );
  const { id, url } = result as { id: string; url: string };
  const { status, body } = await load(server, keyOf(url));
  expect(status).toBe(200);
  expect(body.page).toBe(id);
  using workbook = Workbook.fromJson(body.file ?? '');
  expect(workbook.page(id).html).toContain('New');
});

test('a key works for an hour only, and only as itself', async () => {
  const key = keyOf((await preview(agent, file, 'Summary')).url);
  expect((await load(server, key)).status).toBe(200);
  expect((await server.fetch(`/api/render/${key}`, { method: 'POST' })).status).toBe(405);
  // Another key, a key changed by a letter, and what is no key at all.
  const other = `${key.slice(0, -1)}${key.endsWith('A') ? 'B' : 'A'}`;
  for (const wrong of [other, 'nothing', `${key}x`, '']) {
    expect((await server.fetch(`/api/render/${wrong}`)).status).toBe(404);
  }
  // Still good a minute in, as the minute keys of render_page were not.
  await server.db
    .prepare('UPDATE render_keys SET expires_at = expires_at - ?1')
    .bind(2 * 60_000)
    .run();
  expect((await load(server, key)).status).toBe(200);
  // Its hour over.
  await server.db
    .prepare('UPDATE render_keys SET expires_at = ?1')
    .bind(Date.now() - 1)
    .run();
  expect(await load(server, key)).toEqual({ status: 404, body: { error: 'not_found' } });
  // Keys past their time go when the next is made.
  await preview(agent, file, 'Summary');
  expect(await server.db.prepare('SELECT COUNT(*) AS n FROM render_keys').first('n')).toBe(1);
});

test("a key is for its file: never another's, and nothing once its file is gone", async () => {
  const other = await makeFile(agent, 'Other');
  await addPage(agent, other, 'Summary', '<p>Other</p>');
  const first = keyOf((await preview(agent, file, 'Summary')).url);
  const second = keyOf((await preview(agent, other, 'Summary')).url);
  const one = await load(server, first);
  const two = await load(server, second);
  expect(one.body.file).toContain('Revenue');
  expect(one.body.file).not.toContain('Other');
  expect(two.body.file).toContain('Other');
  expect(two.body.file).not.toContain('Revenue');
  await server.db.prepare('DELETE FROM files WHERE id = ?1').bind(file).run();
  expect((await load(server, first)).status).toBe(404);
  expect((await load(server, second)).status).toBe(200);
});

test("once its agent is revoked, the agent's keys open nothing", async () => {
  const key = keyOf((await preview(agent, file, 'Summary')).url);
  const list = await server.fetch('/api/agents', { headers: { Cookie: session } });
  const [connected] = ((await list.json()) as { agents: { id: string }[] }).agents;
  await post(server, '/api/agents/revoke', { id: connected?.id }, { Cookie: session });
  expect(await load(server, key)).toEqual({ status: 404, body: { error: 'not_found' } });
});

test('once the file is no longer shared with its person, the key opens nothing', async () => {
  // Kim's file, shared with Sam to view: Sam's agent previews it.
  const kim = await connect(server, 'kim@example.com', 'Claude');
  const kims = await mcpClient(server, kim.tokens.access_token);
  const shared = await makeFile(kims, 'Kim', [['Kim', 1]]);
  await addPage(kims, shared, 'Summary', HTML);
  const sam = await server.db
    .prepare("SELECT id FROM accounts WHERE email = 'sam@example.com'")
    .first<string>('id');
  await server.db
    .prepare(
      "INSERT INTO file_access (file_id, account_id, role, created_at) VALUES (?1, ?2, 'view', 0)",
    )
    .bind(shared, sam)
    .run();
  const key = keyOf((await preview(agent, shared, 'Summary')).url);
  expect((await load(server, key)).status).toBe(200);
  await server.db
    .prepare('DELETE FROM file_access WHERE file_id = ?1 AND account_id = ?2')
    .bind(shared, sam)
    .run();
  expect((await load(server, key)).status).toBe(404);
  // Shared again, it opens again: what it checks is access now.
  await server.db
    .prepare(
      "INSERT INTO file_access (file_id, account_id, role, created_at) VALUES (?1, ?2, 'view', 0)",
    )
    .bind(shared, sam)
    .run();
  expect((await load(server, key)).status).toBe(200);
});

test('an agent link that may only view previews its file, until the link is deleted', async () => {
  const { id, token } = await agentLink(server, session, file, 'view');
  const viewer = await mcpClient(server, token);
  const key = keyOf((await preview(viewer, file, 'Summary')).url);
  expect(await server.db.prepare('SELECT actor FROM render_keys').first('actor')).toBe(
    `link:${id}`,
  );
  expect((await load(server, key)).status).toBe(200);
  await post(server, '/api/agent-links/revoke', { id }, { Cookie: session });
  expect((await load(server, key)).status).toBe(404);
});

test('a key with no agent, as one made before keys said theirs, opens nothing', async () => {
  const key = keyOf((await preview(agent, file, 'Summary')).url);
  await server.db.prepare("UPDATE render_keys SET actor = ''").run();
  expect((await load(server, key)).status).toBe(404);
});

test('a page the script deleted, and a file the script made, are refused, and make no key', async () => {
  const gone = await scriptError(
    agent,
    `const wb = await workbooks.open(${JSON.stringify(file)});
     const summary = wb.page('Summary');
     summary.delete();
     return await summary.preview();`,
  );
  expect(gone.error?.message).toBe('Error: The page is not in the workbook any more.');
  const made = await scriptError(
    agent,
    `const wb = await workbooks.create({ name: 'New' });
     return await wb.addPage('P', { html: '<p>Hi</p>' }).preview();`,
  );
  expect(made.error?.message).toBe(
    'Error: The file "New" is made when this script ends: make its preview in the next run.',
  );
  expect(await server.db.prepare('SELECT COUNT(*) AS n FROM render_keys').first('n')).toBe(0);
});
