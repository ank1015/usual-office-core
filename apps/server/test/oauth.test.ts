// Agents signing in with OAuth 2.1 (decision 0014), as an MCP client does it: discovery, dynamic
// registration, the authorization page (sign in with a code, then Allow or Deny), PKCE, tokens,
// refreshing, revoking, and the person's list of connected agents.

import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';

import {
  authorizeUrl,
  connect,
  consent,
  decide,
  mcpClient,
  script,
  pkce,
  REDIRECT,
  register,
  token,
  type Tokens,
} from './agents.ts';
import { AGENT_ORIGIN, post, type Server, signIn, startServer } from './worker.ts';

let server: Server;
beforeAll(async () => {
  server = await startServer({ origin: AGENT_ORIGIN });
});
afterAll(() => server.dispose());
beforeEach(() => server.reset());

const RESOURCE = `${AGENT_ORIGIN}/mcp`;

function mcpPost(bearer?: string): Promise<Response> {
  return server.fetch('/mcp', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
      ...(bearer === undefined ? {} : { Authorization: `Bearer ${bearer}` }),
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }),
  });
}

describe('discovery', () => {
  test('/mcp without a token is challenged, naming its metadata and scope', async () => {
    const response = await mcpPost();
    expect(response.status).toBe(401);
    expect(response.headers.get('WWW-Authenticate')).toBe(
      `Bearer realm="OAuth", resource_metadata="${AGENT_ORIGIN}/.well-known/oauth-protected-resource/mcp", scope="workbooks"`,
    );
    expect((await mcpPost('not-a-token')).status).toBe(401);
  });

  test('the protected resource names this server as its authorization server', async () => {
    const response = await server.fetch('/.well-known/oauth-protected-resource/mcp');
    expect(await response.json()).toMatchObject({
      resource: RESOURCE,
      authorization_servers: [AGENT_ORIGIN],
      scopes_supported: ['workbooks'],
    });
  });

  test('the authorization server says its endpoints, PKCE S256, registration and CIMD', async () => {
    const response = await server.fetch('/.well-known/oauth-authorization-server');
    expect(await response.json()).toMatchObject({
      issuer: AGENT_ORIGIN,
      authorization_endpoint: `${AGENT_ORIGIN}/authorize`,
      token_endpoint: `${AGENT_ORIGIN}/oauth/token`,
      registration_endpoint: `${AGENT_ORIGIN}/oauth/register`,
      revocation_endpoint: `${AGENT_ORIGIN}/oauth/token`,
      code_challenge_methods_supported: ['S256'],
      grant_types_supported: ['authorization_code', 'refresh_token'],
      protected_resources: [RESOURCE],
      client_id_metadata_document_supported: true,
    });
  });

  test('the app is still the app at every other address', async () => {
    expect(await (await server.fetch('/files')).text()).toContain('Usual Office');
  });
});

describe('the authorization page', () => {
  test('signed out, it asks to sign in with a code, naming the client', async () => {
    const clientId = await register(server, 'Claude');
    const response = await server.fetch(authorizeUrl(server, clientId, pkce().challenge));
    expect(response.status).toBe(200);
    const page = await response.text();
    expect(page).toContain('<h1 id="title">Sign in</h1>');
    expect(page).toContain('Sign in to let Claude work on your workbooks.');
    expect(page).toContain('/api/auth/start');
    // Never framed, and only its own script and style run.
    expect(response.headers.get('X-Frame-Options')).toBe('DENY');
    expect(response.headers.get('Content-Security-Policy')).toMatch(
      /default-src 'none'; style-src 'nonce-[^']+'; script-src 'nonce-[^']+'/,
    );
  });

  test('signed in, it asks to allow the client, saying where its access goes', async () => {
    const session = await signIn(server, 'sam@example.com');
    const clientId = await register(server, 'Claude');
    const { page } = await consent(server, session, clientId, pkce().challenge);
    expect(page).toContain('<h1>Claude wants to view and edit your workbooks</h1>');
    expect(page).toContain('Access goes to <strong>127.0.0.1</strong>.');
    expect(page).toContain('Access goes to an app on your computer.');
    expect(page).toContain("Claude named itself: Usual Office can't check that name.");
    expect(page).toContain('Signed in as sam@example.com.');
  });

  test("escapes what the client chose: its name can't be a script", async () => {
    const session = await signIn(server, 'sam@example.com');
    const clientId = await register(server, '<script>alert(1)</script>');
    const { page } = await consent(server, session, clientId, pkce().challenge);
    expect(page).not.toContain('<script>alert(1)</script>');
    expect(page).toContain('&#60;script&#62;alert(1)&#60;/script&#62;');
  });

  test('an unknown client or a redirect it did not register is said here, not redirected', async () => {
    const unknown = await server.fetch(authorizeUrl(server, 'no-such-client', pkce().challenge), {
      redirect: 'manual',
    });
    expect(unknown.status).toBe(400);
    expect(await unknown.text()).toContain("<h1>Can't connect</h1>");

    const clientId = await register(server);
    const elsewhere = authorizeUrl(server, clientId, pkce().challenge).replace(
      encodeURIComponent(REDIRECT),
      encodeURIComponent('https://evil.example/callback'),
    );
    const response = await server.fetch(elsewhere, { redirect: 'manual' });
    expect(response.status).toBe(400);
    expect(response.headers.get('Location')).toBeNull();
  });

  test('without PKCE, the client is sent back with an error', async () => {
    const clientId = await register(server);
    const url = authorizeUrl(server, clientId, 'x').replace(
      /&code_challenge=[^&]*&code_challenge_method=S256/,
      '',
    );
    const response = await server.fetch(url, { redirect: 'manual' });
    expect(response.status).toBe(302);
    const back = new URL(response.headers.get('Location') ?? '');
    expect(`${back.origin}${back.pathname}`).toBe(REDIRECT);
    expect(back.searchParams.get('error')).toBe('invalid_request');
    expect(back.searchParams.get('state')).toBe('state-1');
  });

  test('Deny sends the client back with access_denied, and makes no grant', async () => {
    const session = await signIn(server, 'sam@example.com');
    const clientId = await register(server);
    const { handle, cookies } = await consent(server, session, clientId, pkce().challenge);
    const back = await decide(server, handle, cookies, 'deny');
    expect(back.searchParams.get('error')).toBe('access_denied');
    expect(back.searchParams.get('state')).toBe('state-1');
    expect(back.searchParams.get('iss')).toBe(AGENT_ORIGIN);
    expect(back.searchParams.get('code')).toBeNull();
    const agents = await server.fetch('/api/agents', { headers: { Cookie: session } });
    expect(await agents.json()).toEqual({ agents: [] });
  });

  test('Allow sends the client back with a code and its state', async () => {
    const session = await signIn(server, 'sam@example.com');
    const clientId = await register(server);
    const { handle, cookies } = await consent(server, session, clientId, pkce().challenge);
    const back = await decide(server, handle, cookies, 'allow');
    expect(`${back.origin}${back.pathname}`).toBe(REDIRECT);
    expect(back.searchParams.get('code')).toMatch(/.+/);
    expect(back.searchParams.get('state')).toBe('state-1');
    expect(back.searchParams.get('iss')).toBe(AGENT_ORIGIN);
  });

  test('the consent form works once, only in the browser that opened it, only from this site', async () => {
    const session = await signIn(server, 'sam@example.com');
    const clientId = await register(server);
    const { handle, cookies } = await consent(server, session, clientId, pkce().challenge);
    const form = new URLSearchParams({ handle, decision: 'allow' }).toString();
    const send = (cookie: string, origin = AGENT_ORIGIN) =>
      server.fetch('/authorize', {
        method: 'POST',
        redirect: 'manual',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          Cookie: cookie,
          Origin: origin,
        },
        body: form,
      });
    // Another site's page posting it.
    expect((await send(cookies, 'https://evil.example')).status).toBe(403);
    // Another browser (signed in, but without the form's cookie).
    expect((await send(session)).status).toBe(400);
    expect((await send(cookies)).status).toBe(302);
    // Again.
    expect((await send(cookies)).status).toBe(400);
  });

  test('signed out by the time Allow is pressed, nothing is granted', async () => {
    const session = await signIn(server, 'sam@example.com');
    const clientId = await register(server);
    const { handle, cookies } = await consent(server, session, clientId, pkce().challenge);
    await post(server, '/api/auth/sign-out', {}, { Cookie: session });
    const response = await server.fetch('/authorize', {
      method: 'POST',
      redirect: 'manual',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Cookie: cookies },
      body: new URLSearchParams({ handle, decision: 'allow' }).toString(),
    });
    expect(response.status).toBe(401);
    expect(await response.text()).toContain('signed out. Start connecting again from the app.');
  });
});

/** A code for the client, as a person allowing it gets it back. */
async function codeFor(clientId: string, challenge: string): Promise<string> {
  const session = await signIn(server, 'sam@example.com');
  const { handle, cookies } = await consent(server, session, clientId, challenge);
  return (await decide(server, handle, cookies, 'allow')).searchParams.get('code') ?? '';
}

describe('tokens', () => {
  test('a code and its PKCE verifier give an access token for /mcp and a refresh token', async () => {
    const { tokens } = await connect(server, 'sam@example.com');
    expect(tokens).toMatchObject({ token_type: 'bearer', scope: 'workbooks', expires_in: 3600 });
    expect(tokens.refresh_token).toMatch(/.+/);
    const response = await mcpPost(tokens.access_token);
    expect(response.status).toBe(200);
  });

  test('a wrong verifier, or a code used twice, gives nothing', async () => {
    const clientId = await register(server);
    const { verifier, challenge } = pkce();
    const code = await codeFor(clientId, challenge);
    const form = {
      grant_type: 'authorization_code',
      code,
      redirect_uri: REDIRECT,
      client_id: clientId,
    };
    const wrong = await token(server, { ...form, code_verifier: pkce().verifier });
    expect(wrong.status).toBe(400);
    expect(await wrong.json()).toMatchObject({ error: 'invalid_grant' });
    const right = await token(server, { ...form, code_verifier: verifier });
    expect(right.status).toBe(200);
    const again = await token(server, { ...form, code_verifier: verifier });
    expect(again.status).toBe(400);
    expect(await again.json()).toMatchObject({ error: 'invalid_grant' });
  });

  test('a refresh token gives new tokens, and is replaced', async () => {
    const { tokens, clientId } = await connect(server, 'sam@example.com');
    const response = await token(server, {
      grant_type: 'refresh_token',
      refresh_token: tokens.refresh_token,
      client_id: clientId,
    });
    expect(response.status).toBe(200);
    const fresh = (await response.json()) as Tokens;
    expect(fresh.access_token).not.toBe(tokens.access_token);
    expect(fresh.refresh_token).not.toBe(tokens.refresh_token);
    expect((await mcpPost(fresh.access_token)).status).toBe(200);
  });

  test('a token the client revokes (RFC 7009) stops working', async () => {
    const { tokens, clientId } = await connect(server, 'sam@example.com');
    const response = await server.fetch('/oauth/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ token: tokens.access_token, client_id: clientId }).toString(),
    });
    expect(response.status).toBe(200);
    expect((await mcpPost(tokens.access_token)).status).toBe(401);
  });

  test("a token is for this server's /mcp only", async () => {
    const clientId = await register(server);
    const { verifier, challenge } = pkce();
    const code = await codeFor(clientId, challenge);
    const response = await token(server, {
      grant_type: 'authorization_code',
      code,
      redirect_uri: REDIRECT,
      client_id: clientId,
      code_verifier: verifier,
      resource: 'https://elsewhere.example/mcp',
    });
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error: 'invalid_target' });
  });
});

describe('connected agents', () => {
  test('are listed for their person, newest first, and only for them', async () => {
    const first = await connect(server, 'sam@example.com', 'Claude Code');
    const second = await connect(server, 'sam@example.com', 'Claude');
    await connect(server, 'kim@example.com', 'Other agent');
    const response = await server.fetch('/api/agents', { headers: { Cookie: second.session } });
    const { agents } = (await response.json()) as { agents: { name: string; id: string }[] };
    expect(agents.map((agent) => agent.name)).toEqual(['Claude', 'Claude Code']);
    expect(first.session).not.toBe(second.session);
    expect((await server.fetch('/api/agents')).status).toBe(401);
  });

  test('a client allowed again replaces its earlier connection', async () => {
    const session = await signIn(server, 'sam@example.com');
    const clientId = await register(server);
    for (let i = 0; i < 2; i++) {
      const { handle, cookies } = await consent(server, session, clientId, pkce().challenge);
      await decide(server, handle, cookies, 'allow');
    }
    const response = await server.fetch('/api/agents', { headers: { Cookie: session } });
    expect(((await response.json()) as { agents: unknown[] }).agents).toHaveLength(1);
  });

  test('revoked, an agent is refused at once, and cannot refresh', async () => {
    const { tokens, clientId, session } = await connect(server, 'sam@example.com');
    const client = await mcpClient(server, tokens.access_token);
    await script(client, 'return await workbooks.list();');
    const list = await server.fetch('/api/agents', { headers: { Cookie: session } });
    const [agent] = ((await list.json()) as { agents: { id: string }[] }).agents;
    const revoked = await post(
      server,
      '/api/agents/revoke',
      { id: agent?.id },
      { Cookie: session },
    );
    expect(await revoked.json()).toEqual({ ok: true });
    expect((await mcpPost(tokens.access_token)).status).toBe(401);
    const refreshed = await token(server, {
      grant_type: 'refresh_token',
      refresh_token: tokens.refresh_token,
      client_id: clientId,
    });
    expect(refreshed.status).toBe(400);
    const after = await server.fetch('/api/agents', { headers: { Cookie: session } });
    expect(await after.json()).toEqual({ agents: [] });
  });

  test("one person cannot revoke another's agent", async () => {
    await connect(server, 'sam@example.com');
    const kim = await signIn(server, 'kim@example.com');
    const id = await server.db.prepare('SELECT id FROM agent_connections').first<string>('id');
    const response = await post(server, '/api/agents/revoke', { id }, { Cookie: kim });
    expect(response.status).toBe(404);
    expect(await server.db.prepare('SELECT COUNT(*) AS n FROM agent_connections').first('n')).toBe(
      1,
    );
  });
});

describe('before OAuth is set up (no KV)', () => {
  test('signing agents in is unavailable; the endpoint still challenges', async () => {
    const bare = await startServer({ origin: AGENT_ORIGIN, oauth: false });
    try {
      expect((await bare.fetch('/.well-known/oauth-authorization-server')).status).toBe(503);
      expect((await bare.fetch('/authorize')).status).toBe(503);
      const response = await bare.fetch('/mcp', { method: 'POST', body: '{}' });
      expect(response.status).toBe(401);
    } finally {
      await bare.dispose();
    }
  });
});

test('over http to anywhere but this computer, the agents are sent to https', async () => {
  const plain = await startServer();
  try {
    const response = await plain.fetch('/mcp', { redirect: 'manual' });
    expect(response.status).toBe(308);
    expect(response.headers.get('Location')).toBe('https://office.test/mcp');
  } finally {
    await plain.dispose();
  }
});
