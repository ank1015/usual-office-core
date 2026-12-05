// The Worker as it is deployed before and after Cloudflare is set up for it (docs/server.md).

import { afterEach, expect, test } from 'vitest';

import { post, type Server, startServer } from './worker.ts';

let server: Server | undefined;
afterEach(async () => {
  await server?.dispose();
  server = undefined;
});

test('with no database, the API is unavailable and the app is served', async () => {
  server = await startServer({ database: false });
  const me = await server.fetch('/api/me');
  expect(me.status).toBe(503);
  expect(await me.json()).toEqual({ error: 'unavailable' });
  const start = await post(server, '/api/auth/start', { email: 'sam@example.com' });
  expect(start.status).toBe(503);
  expect(await (await server.fetch('/')).text()).toContain('Usual Office');
});

test('with nothing to send email by, no code is made', async () => {
  server = await startServer({ devCodes: false });
  const response = await post(server, '/api/auth/start', { email: 'sam@example.com' });
  expect(response.status).toBe(503);
  expect(await response.json()).toEqual({ error: 'unavailable' });
  expect(await server.db.prepare('SELECT COUNT(*) AS n FROM one_time_codes').first('n')).toBe(0);
});

test('with email, the code is sent and never given back, even with the test hook on', async () => {
  server = await startServer({ email: true, devCodes: true });
  const response = await post(server, '/api/auth/start', { email: 'sam@example.com' });
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ ok: true });
  expect(await server.db.prepare('SELECT COUNT(*) AS n FROM one_time_codes').first('n')).toBe(1);
});
