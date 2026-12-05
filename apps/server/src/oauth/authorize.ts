// The authorization endpoint (`/authorize`): where an MCP client sends the person.
//
//   GET   the request is checked (client, redirect, PKCE, resource). Signed out, the sign-in page
//         (the app's own email and code); signed in, the consent page: Allow or Deny.
//   POST  the consent form. Allow makes the connection and the grant, and goes back to the
//         client with a code; Deny goes back with `access_denied`.
//
// A request that cannot go back to the client (an unknown client, a redirect it did not
// register) is said on a page here, never redirected.

import {
  AuthorizationError,
  CimdFetchError,
  type OAuthHelpers,
} from '@cloudflare/workers-oauth-provider';

import type { Env } from '../env.ts';
import { SCOPE } from '../mcp/handler.ts';
import { brandOf } from './brand.ts';
import { addConnection, dropConnection } from './connections.ts';
import { consentPage, htmlResponse, problemPage, signInPage } from './pages.ts';
import { serversFor } from './server.ts';
import { signedIn } from './session.ts';

export async function authorize(request: Request, env: Env, db: D1Database): Promise<Response> {
  const oauth = serversFor(new URL(request.url).origin).authorization.getOAuthApi(env);
  try {
    if (request.method === 'GET') return await show(request, db, oauth);
    if (request.method === 'POST') return await decide(request, db, oauth);
    return new Response(null, { status: 405, headers: { Allow: 'GET, POST' } });
  } catch (error) {
    if (error instanceof AuthorizationError && error.redirectTo !== undefined) {
      return redirect(error.redirectTo);
    }
    if (error instanceof AuthorizationError) {
      return htmlResponse(
        problemPage(error.description ?? 'This request to connect is not valid.'),
        400,
      );
    }
    if (error instanceof CimdFetchError) {
      return htmlResponse(
        problemPage("This app couldn't be checked: its details didn't load."),
        400,
      );
    }
    throw error;
  }
}

function redirect(to: string, headers = new Headers()): Response {
  headers.set('Location', to);
  headers.set('Cache-Control', 'no-store');
  return new Response(null, { status: 302, headers });
}

async function show(request: Request, db: D1Database, oauth: OAuthHelpers): Promise<Response> {
  const asked = await oauth.parseAuthRequest(request);
  const details = await oauth.describeConsent(asked);
  const account = await signedIn(request, db);
  if (account === undefined) return htmlResponse(signInPage(details.clientName));
  const consent = await oauth.beginConsent(asked);
  return htmlResponse(consentPage(details, consent.handle, account.email), 200, consent.headers);
}

async function decide(request: Request, db: D1Database, oauth: OAuthHelpers): Promise<Response> {
  // The form is this site's own page's; a post from another site's is refused.
  if (request.headers.get('Origin') !== new URL(request.url).origin) {
    return htmlResponse(problemPage('This request to connect came from another site.'), 403);
  }
  const form = await request.formData();
  const handle = String(form.get('handle') ?? '');
  const account = await signedIn(request, db);
  if (account === undefined) {
    return htmlResponse(
      problemPage("You're signed out. Start connecting again from the app."),
      401,
    );
  }
  if (form.get('decision') !== 'allow') {
    const denied = await oauth.denyConsent(request, handle);
    return new Response(null, { status: 302, headers: denied.headers });
  }
  const approved = await oauth.approveConsent(request, handle, { scope: [SCOPE] });
  const client = await oauth.describeConsent(approved.request);
  const props = await addConnection(
    db,
    account.id,
    approved.request.clientId,
    client.clientName,
    // Claude's or ChatGPT's only when its code goes back to their site.
    brandOf(approved.request.redirectUri),
  );
  let redirectTo: string;
  try {
    ({ redirectTo } = await oauth.completeAuthorization({
      request: approved.request,
      userId: account.id,
      metadata: props,
      scope: [SCOPE],
      props,
    }));
  } catch (error) {
    await dropConnection(db, props.connection);
    throw error;
  }
  return redirect(redirectTo, approved.headers);
}
