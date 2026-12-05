// The MCP endpoint (`/mcp`): MCP's streamable HTTP, served by the official SDK, statelessly
// (each request is answered by its own server, which holds nothing between requests: 2025-era
// clients' `initialize` and the 2026-07-28 revision's per-request envelope alike). It is reached
// only through the OAuth resource server (src/oauth/server.ts), which has checked the token and
// says who the request acts for.

import { insufficientScope, type OAuthResourceContext } from '@cloudflare/workers-oauth-provider';
import { createMcpHandler } from '@modelcontextprotocol/server';

import type { Env } from '../env.ts';
import { failure } from '../http.ts';
import { accessFor } from './access.ts';
import type { Actor } from './actor.ts';
import { loadEngine } from './engine.ts';
import { mcpServer } from './tools.ts';

/** What a person allows: their workbooks, to view and edit. Agent links carry it too. */
export const SCOPE = 'workbooks';

export async function mcp(
  request: Request,
  env: Env,
  ctx: OAuthResourceContext<Actor>,
): Promise<Response> {
  const db = env.DB;
  if (db === undefined) return failure(503, 'unavailable');
  if (!ctx.auth.scope.includes(SCOPE)) return insufficientScope(ctx.auth, [SCOPE]);
  // MCP asks servers to refuse pages of other sites, which a browser names in `Origin`.
  const origin = request.headers.get('Origin');
  if (origin !== null && origin !== new URL(request.url).origin) return failure(403, 'forbidden');
  loadEngine();
  const access = accessFor(env, db);
  // Links to files and previews are on the address the agent reached.
  const app = new URL(request.url).origin;
  const handler = createMcpHandler(() => mcpServer(db, access, ctx.props, app));
  return handler.fetch(request, {
    authInfo: { token: ctx.auth.token, clientId: ctx.auth.clientId ?? '', scopes: ctx.auth.scope },
  });
}
