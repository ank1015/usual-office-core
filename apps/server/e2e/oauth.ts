// An MCP client signing in with OAuth as an app does: it registers itself, the person allows it
// in a browser that is signed in, and the code comes back to the app's own callback — here
// caught in the browser, as the app's site would receive it.

import {
  Client,
  type OAuthClientInformationMixed,
  type OAuthClientMetadata,
  type OAuthClientProvider,
  type OAuthTokens,
  StreamableHTTPClientTransport,
} from '@modelcontextprotocol/client';
import { expect, type Page } from '@playwright/test';

/** Claude's callback on claude.ai: an agent whose code goes there is Claude's (decision 0019). */
export const CLAUDE_CALLBACK = 'https://claude.ai/api/mcp/auth_callback';

class App implements OAuthClientProvider {
  information: OAuthClientInformationMixed | undefined;
  saved: OAuthTokens | undefined;
  verifier = '';
  authorization: URL | undefined;

  readonly name: string;
  readonly callback: string;

  constructor(name: string, callback: string) {
    this.name = name;
    this.callback = callback;
  }

  get redirectUrl() {
    return this.callback;
  }

  get clientMetadata(): OAuthClientMetadata {
    return {
      client_name: this.name,
      redirect_uris: [this.callback],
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

/**
 * An MCP client named `name`, its code going to `callback`, allowed by the person signed in in
 * `page`'s browser (in a tab of its own, which is closed after).
 */
export async function connectApp(
  page: Page,
  baseURL: string | undefined,
  name: string,
  callback: string,
): Promise<Client> {
  const endpoint = new URL('/mcp', baseURL);
  const app = new App(name, callback);
  await expect(
    new Client({ name, version: '1.0.0' }).connect(
      new StreamableHTTPClientTransport(endpoint, { authProvider: app }),
    ),
  ).rejects.toThrow();
  const tab = await page.context().newPage();
  await tab.route(`${callback}**`, (route) => route.fulfill({ body: 'Connected.' }));
  await tab.goto(app.authorization?.toString() ?? '');
  const [back] = await Promise.all([
    tab.waitForRequest((request) => request.url().startsWith(callback)),
    tab.getByRole('button', { name: 'Allow' }).click(),
  ]);
  await tab.close();
  await new StreamableHTTPClientTransport(endpoint, { authProvider: app }).finishAuth(
    new URL(back.url()).searchParams,
  );
  const client = new Client({ name, version: '1.0.0' });
  await client.connect(new StreamableHTTPClientTransport(endpoint, { authProvider: app }));
  return client;
}
