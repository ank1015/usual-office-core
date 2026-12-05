// An agent on the real Worker (`wrangler dev`, a fresh local D1, workbooks in their rooms): the
// MCP SDK's client connects to /mcp as Claude would, is sent to sign in, and the person signs in
// with their code and allows it in the browser; the agent then works on a workbook by running
// scripts, and the person stops it from Connected agents in the account menu. An agent with an
// agent link. And an agent's change, made by a script, seen at once in the file a person has open.

import {
  Client,
  type OAuthClientInformationMixed,
  type OAuthClientMetadata,
  type OAuthClientProvider,
  type OAuthTokens,
  StreamableHTTPClientTransport,
} from '@modelcontextprotocol/client';
import { expect, type Page, test } from '@playwright/test';

import { newSheet } from '../../../spec/acceptance/workbooks.ts';

import { CLAUDE_CALLBACK, connectApp } from './oauth.ts';
import { inFile, run, runOk } from './run.ts';

/** Where the agent's sign-in comes back: the browser's request there is caught, not served. */
const REDIRECT = 'http://127.0.0.1:43219/callback';

/** What an MCP client keeps: its registration, its tokens, the PKCE verifier. */
class Agent implements OAuthClientProvider {
  information: OAuthClientInformationMixed | undefined;
  saved: OAuthTokens | undefined;
  verifier = '';
  authorization: URL | undefined;

  get redirectUrl() {
    return REDIRECT;
  }

  get clientMetadata(): OAuthClientMetadata {
    return {
      client_name: 'Test agent',
      redirect_uris: [REDIRECT],
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      token_endpoint_auth_method: 'none',
    };
  }

  clientInformation() {
    return this.information;
  }

  saveClientInformation(information: OAuthClientInformationMixed) {
    this.information = information;
  }

  tokens() {
    return this.saved;
  }

  saveTokens(tokens: OAuthTokens) {
    this.saved = tokens;
  }

  redirectToAuthorization(url: URL) {
    this.authorization = url;
  }

  saveCodeVerifier(verifier: string) {
    this.verifier = verifier;
  }

  codeVerifier() {
    return this.verifier;
  }
}

/** Signs in on the page shown, with the code the test hook gives back. */
async function signIn(page: Page, email: string) {
  await page.getByRole('textbox', { name: 'Email' }).fill(email);
  const [response] = await Promise.all([
    page.waitForResponse((r) => r.url().endsWith('/api/auth/start')),
    page.getByRole('button', { name: 'Next' }).click(),
  ]);
  const { code } = (await response.json()) as { code: string };
  await page.getByRole('textbox', { name: `Code sent to ${email}` }).fill(code);
  await page.getByRole('button', { name: 'Sign in' }).click();
}

test('an agent signs in for a person, works on a workbook, and is stopped by them', async ({
  page,
  baseURL,
}) => {
  const endpoint = new URL('/mcp', baseURL);
  const agent = new Agent();

  // Not signed in: the client registers itself and is sent to the authorization page.
  const first = new Client({ name: 'test-agent', version: '1.0.0' });
  await expect(
    first.connect(new StreamableHTTPClientTransport(endpoint, { authProvider: agent })),
  ).rejects.toThrow();
  expect(agent.authorization?.pathname).toBe('/authorize');

  // The person signs in there with their code, and allows it.
  await page.route(`${REDIRECT}**`, (route) => route.fulfill({ body: 'Connected.' }));
  await page.goto(agent.authorization?.toString() ?? '');
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
  await expect(page.getByText('Sign in to let Test agent work on your workbooks.')).toBeVisible();
  await signIn(page, 'sam@example.com');
  await expect(
    page.getByRole('heading', { name: 'Test agent wants to view and edit your workbooks' }),
  ).toBeVisible();
  await expect(page.getByText('Signed in as sam@example.com.')).toBeVisible();
  const [back] = await Promise.all([
    page.waitForRequest((request) => request.url().startsWith(REDIRECT)),
    page.getByRole('button', { name: 'Allow' }).click(),
  ]);
  // The code, its state, and the issuer (RFC 9207), which the client checks.
  const callback = new URL(back.url()).searchParams;
  expect(callback.get('code')).toMatch(/.+/);
  expect(callback.get('iss')).toBe(new URL(baseURL ?? '').origin);
  await new StreamableHTTPClientTransport(endpoint, { authProvider: agent }).finishAuth(callback);

  // Signed in, it works on a workbook of the person's.
  const client = new Client({ name: 'test-agent', version: '1.0.0' });
  await client.connect(new StreamableHTTPClientTransport(endpoint, { authProvider: agent }));
  const made = await runOk(
    client,
    `const wb = await workbooks.create({ name: 'Budget' });
     wb.sheet('Sheet1').range('A1').setValues([['Rent', 1200], ['Food', 300], ['Total', '=SUM(B1:B2)']]);
     return wb.id;`,
  );
  const file = made.result as string;
  expect(made.workbooks).toEqual([
    {
      name: 'Budget',
      link: `${new URL(baseURL ?? '').origin}/#/sheet/${file}`,
      change: { placed: true, version: 1 },
    },
  ]);
  expect(
    await runOk(
      client,
      inFile(
        file,
        "const total = wb.sheet('Sheet1').range('A3:B3');\nreturn [total.values, total.formulas];",
      ),
    ),
  ).toMatchObject({ result: [[['Total', 1500]], [['Total', '=SUM(B1:B2)']]] });
  // A script that throws sends nothing.
  const thrown = await run(
    client,
    inFile(
      file,
      "wb.sheet('Sheet1').range('B1').setValues([[0]]);\nthrow new Error('Changed my mind');",
    ),
  );
  expect(thrown).toMatchObject({
    isError: true,
    error: { message: 'Error: Changed my mind', line: 3 },
  });
  expect(
    await runOk(client, inFile(file, "return wb.sheet('Sheet1').range('B1').values;")),
  ).toMatchObject({
    result: [[1200]],
  });

  // An agent link the owner makes works in any client, as its bearer token; to view, it only reads.
  const link = await page.request.post('/api/agent-links/create', {
    data: { file, role: 'view', label: 'Reader' },
  });
  const { token } = (await link.json()) as { token: string };
  const reader = new Client({ name: 'reader', version: '1.0.0' });
  await reader.connect(
    new StreamableHTTPClientTransport(endpoint, { authProvider: { token: async () => token } }),
  );
  expect(
    await runOk(reader, 'return (await workbooks.list()).map((f) => [f.id, f.access]);'),
  ).toMatchObject({
    result: [[file, 'view']],
  });
  const write = await run(reader, inFile(file, "wb.sheet('Sheet1').range('B1').setValues([[0]]);"));
  expect(write).toMatchObject({
    isError: true,
    error: { message: 'Error: You may only view "Budget": it cannot be changed.', line: 2 },
  });

  // The person stops it, from the account menu.
  await page.goto('/');
  await page.getByRole('button', { name: 'Account manager for sam@example.com' }).click();
  await page
    .getByRole('menu', { name: 'Account' })
    .getByRole('menuitem', { name: 'Connected agents' })
    .click();
  const dialog = page.getByRole('dialog', { name: 'Connected agents' });
  const list = dialog.getByRole('list', { name: 'Connected agents' });
  await expect(list.getByRole('listitem')).toHaveCount(1);
  await expect(list.getByRole('listitem')).toContainText('Test agent');
  await dialog.getByRole('button', { name: 'Revoke Test agent' }).click();
  await expect(dialog.getByText('No agents are connected.')).toBeVisible();
  await expect(run(client, 'return 1;')).rejects.toThrow();
  await dialog.getByRole('button', { name: 'Close' }).click();
  await expect(dialog).toBeHidden();
});

test('Deny sends the agent back with nothing', async ({ page, baseURL }) => {
  const agent = new Agent();
  const client = new Client({ name: 'test-agent', version: '1.0.0' });
  await expect(
    client.connect(
      new StreamableHTTPClientTransport(new URL('/mcp', baseURL), { authProvider: agent }),
    ),
  ).rejects.toThrow();
  await page.route(`${REDIRECT}**`, (route) => route.fulfill({ body: 'Not connected.' }));
  await page.goto(agent.authorization?.toString() ?? '');
  await signIn(page, 'kim@example.com');
  const [back] = await Promise.all([
    page.waitForRequest((request) => request.url().startsWith(REDIRECT)),
    page.getByRole('button', { name: 'Deny' }).click(),
  ]);
  const query = new URL(back.url()).searchParams;
  expect(query.get('error')).toBe('access_denied');
  expect(query.get('code')).toBeNull();
});

/** Signs in through the app's dialog, with the code the test hook gives. */
async function signInHere(page: Page, email: string) {
  await page.getByRole('button', { name: 'Sign in' }).click();
  const dialog = page.getByRole('dialog', { name: 'Sign in' });
  await dialog.getByRole('textbox', { name: 'Email' }).fill(email);
  const [response] = await Promise.all([
    page.waitForResponse((r) => r.url().endsWith('/api/auth/start')),
    dialog.getByRole('button', { name: 'Next' }).click(),
  ]);
  const { code } = (await response.json()) as { code: string };
  const enter = page.getByRole('dialog', { name: 'Enter code' });
  await enter.getByRole('textbox', { name: /^Code sent to/ }).fill(code);
  await enter.getByRole('button', { name: 'Sign in' }).click();
  await expect(enter).toBeHidden();
}

test("an agent's script changes a file a person has open, seen at once", async ({
  page,
  baseURL,
}) => {
  await page.setViewportSize({ width: 1512, height: 806 });
  const email = `run-${crypto.randomUUID().slice(0, 8)}@example.com`;
  await page.goto('/');
  await newSheet(page);
  await expect(page.getByRole('grid', { name: 'Sheet' })).toBeVisible();
  await page.keyboard.type('Rent');
  await page.keyboard.press('Tab');
  await page.keyboard.type('1200\n');
  await expect(page.getByRole('status').first()).toHaveText('All changes saved');
  await page.getByRole('link', { name: 'Back to the workspace' }).click();
  await signInHere(page, email);
  const backup = page.getByRole('dialog', { name: 'Back up your files' });
  await backup.getByRole('button', { name: 'Back up' }).click();
  await expect(backup).toBeHidden();
  await page.getByRole('link', { name: 'Untitled workbook' }).click();
  const cell = (address: string) => page.getByRole('gridcell', { name: address, exact: true });
  await expect(cell('B1')).toHaveText('1200');

  const claude = await connectApp(page, baseURL, 'Claude', CLAUDE_CALLBACK);
  const answer = await runOk(
    claude,
    `const [file] = await workbooks.list({ query: 'untitled' });
     const wb = await workbooks.open(file.id);
     const sheet = wb.sheet('Sheet1');
     const rent = sheet.range('B1').values[0][0];
     sheet.range('A2').setValues([['Rent, a year', '=B1*12']]);
     return rent;`,
  );
  expect(answer).toMatchObject({ result: 1200, workbooks: [{ change: { placed: true } }] });
  await expect(cell('A2')).toHaveText('Rent, a year');
  await expect(cell('B2')).toHaveText('14400');
  await claude.close();
});

test('a person makes an agent token, which an agent sends as its header, and revokes it', async ({
  page,
  baseURL,
}) => {
  const email = `token-${crypto.randomUUID().slice(0, 8)}@example.com`;
  await page.goto('/');
  await signInHere(page, email);
  await page.getByRole('button', { name: `Account manager for ${email}` }).click();
  await page
    .getByRole('menu', { name: 'Account' })
    .getByRole('menuitem', { name: 'Connected agents' })
    .click();
  const agents = page.getByRole('dialog', { name: 'Connected agents' });
  await expect(agents.getByText('No agents are connected.')).toBeVisible();
  await agents.getByRole('button', { name: 'New token' }).click();

  const naming = page.getByRole('dialog', { name: 'New token' });
  await naming.getByRole('textbox', { name: 'Name' }).fill('Build bot');
  await naming.getByRole('button', { name: 'Create' }).click();

  // Shown once, with the endpoint.
  const made = page.getByRole('dialog', { name: 'Token for Build bot' });
  await expect(made.getByText("Copy the token now. It won't be shown again.")).toBeVisible();
  const endpoint = new URL('/mcp', baseURL);
  await expect(made.getByRole('textbox', { name: 'Endpoint' })).toHaveValue(endpoint.toString());
  const token = await made.getByRole('textbox', { name: 'Token' }).inputValue();
  expect(token).toMatch(/^uot_/);
  await expect(made.getByRole('button', { name: 'Copy token' })).toBeVisible();

  // Any MCP client: the token in its Authorization header, no sign-in.
  const bot = new Client({ name: 'build-bot', version: '1.0.0' });
  await bot.connect(
    new StreamableHTTPClientTransport(endpoint, {
      requestInit: { headers: { Authorization: `Bearer ${token}` } },
    }),
  );
  expect(
    await runOk(bot, "const wb = await workbooks.create({ name: 'Report' }); return wb.name;"),
  ).toMatchObject({ result: 'Report' });

  await made.getByRole('button', { name: 'Done' }).click();
  const list = agents.getByRole('list', { name: 'Connected agents' });
  await expect(list.getByRole('listitem')).toHaveCount(1);
  await expect(list.getByRole('listitem')).toContainText('Build bot');
  await expect(list.getByRole('listitem')).toContainText('Token made');
  await agents.getByRole('button', { name: 'Revoke Build bot' }).click();
  await expect(agents.getByText('No agents are connected.')).toBeVisible();
  await expect(run(bot, 'return 1;')).rejects.toThrow();
  await bot.close();
});
