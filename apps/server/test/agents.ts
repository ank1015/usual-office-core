// Agents in the tests: an MCP client signed in by OAuth as a client does it (registration, PKCE,
// the authorization page, consent, the token), or holding an agent link; and the SDK's MCP
// client talking to /mcp through the harness.

import { createHash, randomBytes } from 'node:crypto';

import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';

import { post, type Server, signIn } from './worker.ts';

export const REDIRECT = 'http://127.0.0.1:33418/callback';

function base64url(bytes: Buffer): string {
  return bytes.toString('base64url');
}

export function pkce(): { verifier: string; challenge: string } {
  const verifier = base64url(randomBytes(32));
  return { verifier, challenge: base64url(createHash('sha256').update(verifier).digest()) };
}

/** Dynamic client registration (RFC 7591), as Claude Code does. */
export async function register(
  server: Server,
  name = 'Claude',
  redirect = REDIRECT,
): Promise<string> {
  const response = await server.fetch('/oauth/register', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      client_name: name,
      redirect_uris: [redirect],
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      token_endpoint_auth_method: 'none',
    }),
  });
  if (response.status !== 201) {
    throw new Error(`Not registered: ${response.status} ${await response.text()}`);
  }
  return ((await response.json()) as { client_id: string }).client_id;
}

export function authorizeUrl(
  server: Server,
  clientId: string,
  challenge: string,
  state = 'state-1',
  redirect = REDIRECT,
): string {
  const query = new URLSearchParams({
    response_type: 'code',
    client_id: clientId,
    redirect_uri: redirect,
    code_challenge: challenge,
    code_challenge_method: 'S256',
    state,
    scope: 'workbooks',
    resource: `${server.origin}/mcp`,
  });
  return `/authorize?${query}`;
}

/** The `name=value`s of every cookie a response sets, as a browser sends them back. */
export function cookiesOf(response: Response): string[] {
  return response.headers.getSetCookie().map((set) => set.split(';')[0] ?? '');
}

/** The consent page for a signed-in person: its form's handle and its binding cookie. */
export async function consent(
  server: Server,
  session: string,
  clientId: string,
  challenge: string,
  redirect = REDIRECT,
): Promise<{ page: string; handle: string; cookies: string }> {
  const response = await server.fetch(
    authorizeUrl(server, clientId, challenge, 'state-1', redirect),
    {
      headers: { Cookie: session },
    },
  );
  const page = await response.text();
  if (response.status !== 200) throw new Error(`No consent page: ${response.status} ${page}`);
  const handle = /name="handle" value="([^"]+)"/.exec(page)?.[1];
  if (handle === undefined) throw new Error(`No consent form: ${page}`);
  return { page, handle, cookies: [session, ...cookiesOf(response)].join('; ') };
}

/** Allow (or Deny) on the consent page: where the browser is sent. */
export async function decide(
  server: Server,
  handle: string,
  cookies: string,
  decision: 'allow' | 'deny',
): Promise<URL> {
  const response = await server.fetch('/authorize', {
    method: 'POST',
    redirect: 'manual',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Cookie: cookies },
    body: new URLSearchParams({ handle, decision }).toString(),
  });
  const location = response.headers.get('Location');
  if (response.status !== 302 || location === null) {
    throw new Error(`Not sent back: ${response.status} ${await response.text()}`);
  }
  return new URL(location);
}

export type Tokens = {
  access_token: string;
  refresh_token: string;
  token_type: string;
  expires_in: number;
  scope: string;
};

export function token(server: Server, form: Record<string, string>): Promise<Response> {
  return server.fetch('/oauth/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(form).toString(),
  });
}

/** A person signs in and allows a new client: its tokens. */
export async function connect(
  server: Server,
  email: string,
  name = 'Claude',
  /** Where its code goes: a test hook's own address, or (as Claude's) claude.ai's. */
  redirect = REDIRECT,
): Promise<{ tokens: Tokens; clientId: string; session: string }> {
  const session = await signIn(server, email);
  const clientId = await register(server, name, redirect);
  const { verifier, challenge } = pkce();
  const { handle, cookies } = await consent(server, session, clientId, challenge, redirect);
  const back = await decide(server, handle, cookies, 'allow');
  const code = back.searchParams.get('code') ?? '';
  const response = await token(server, {
    grant_type: 'authorization_code',
    code,
    redirect_uri: redirect,
    client_id: clientId,
    code_verifier: verifier,
    resource: `${server.origin}/mcp`,
  });
  if (response.status !== 200) throw new Error(`No tokens: ${await response.text()}`);
  return { tokens: (await response.json()) as Tokens, clientId, session };
}

/** An agent link to `file`, made by its owner. */
export async function agentLink(
  server: Server,
  session: string,
  file: string,
  role: 'view' | 'edit',
  label?: string,
): Promise<{ id: string; token: string }> {
  const response = await post(
    server,
    '/api/agent-links/create',
    { file, role, ...(label === undefined ? {} : { label }) },
    { Cookie: session },
  );
  const body = (await response.json()) as { link: { id: string }; token: string };
  if (response.status !== 201) throw new Error(`No link: ${JSON.stringify(body)}`);
  return { id: body.link.id, token: body.token };
}

/** The SDK's MCP client, on /mcp with a bearer token, through the harness. */
export async function mcpClient(server: Server, bearer: string): Promise<Client> {
  const transport = new StreamableHTTPClientTransport(new URL(`${server.origin}/mcp`), {
    authProvider: { token: () => Promise.resolve(bearer) },
    fetch: (url, init) => {
      const { pathname, search } = new URL(url.toString());
      return server.fetch(`${pathname}${search}`, init);
    },
  });
  const client = new Client({ name: 'test-agent', version: '1.0.0' });
  await client.connect(transport);
  return client;
}

/** A tool's answer: its JSON, or its error's text. */
export async function call(
  client: Client,
  name: string,
  args: Record<string, unknown> = {},
): Promise<{ error: false; value: Record<string, unknown> } | { error: true; text: string }> {
  const result = await client.callTool({ name, arguments: args });
  const content = result.content as { type: string; text: string }[];
  const text = content.map((part) => part.text).join('');
  if (result.isError === true) return { error: true, text };
  return { error: false, value: JSON.parse(text) as Record<string, unknown> };
}

/** A tool's JSON, or the test fails saying why it was refused. */
export async function ok(
  client: Client,
  name: string,
  args: Record<string, unknown> = {},
): Promise<Record<string, unknown>> {
  const result = await call(client, name, args);
  if (result.error) throw new Error(`${name} was refused: ${result.text}`);
  return result.value;
}

/** A tool's error text, or the test fails because it was not refused. */
export async function refusal(
  client: Client,
  name: string,
  args: Record<string, unknown> = {},
): Promise<string> {
  const result = await call(client, name, args);
  if (!result.error) throw new Error(`${name} was not refused: ${JSON.stringify(result.value)}`);
  return result.text;
}

/** What `run` gives back: always JSON. */
export type RunAnswer = {
  result?: unknown;
  logs?: string[];
  cut?: string[];
  workbooks?: {
    name: string;
    link: string;
    change: { placed: true; version: number } | { refused: string } | null;
    errorsAdded?: { sheet: string; cell: string; formula: string; error: string }[];
  }[];
  error?: { message: string; line?: number };
};

/** Runs a script: its answer, and whether it is an error. */
export async function run(client: Client, code: string): Promise<RunAnswer & { isError: boolean }> {
  const result = await client.callTool({ name: 'run', arguments: { script: code } });
  const content = result.content as { type: string; text: string }[];
  const text = content.map((part) => part.text).join('');
  return { ...(JSON.parse(text) as RunAnswer), isError: result.isError === true };
}

/** A script's answer, or the test fails saying what it threw. */
export async function script(client: Client, code: string): Promise<RunAnswer> {
  const { isError, ...answer } = await run(client, code);
  if (isError) throw new Error(`The script failed: ${JSON.stringify(answer)}`);
  return answer;
}

/** A script's error, or the test fails because it did not fail. */
export async function scriptError(client: Client, code: string): Promise<RunAnswer> {
  const { isError, ...answer } = await run(client, code);
  if (!isError) throw new Error(`The script did not fail: ${JSON.stringify(answer)}`);
  return answer;
}

/** A new workbook, made by a script, with `values` from A1 of its first sheet: its ID. */
export async function makeFile(
  client: Client,
  name: string,
  values?: unknown[][],
): Promise<string> {
  const write =
    values === undefined
      ? ''
      : `wb.sheet('Sheet1').range('A1').setValues(${JSON.stringify(values)});`;
  const { result } = await script(
    client,
    `const wb = await workbooks.create({ name: ${JSON.stringify(name)} });\n${write}\nreturn wb.id;`,
  );
  return result as string;
}
