// The addresses agents use, outside /api: the MCP endpoint, and OAuth's (src/oauth/server.ts).
// Each must also be in `run_worker_first` (wrangler.jsonc), or the app's index.html answers it.

import type { Env } from '../env.ts';
import { failure, json } from '../http.ts';
import { placedChanges } from '../mcp/memory.ts';
import { authorize } from './authorize.ts';
import { MCP_PATH, serversFor } from './server.ts';

const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]']);

export function isAgentPath(pathname: string): boolean {
  return (
    pathname === MCP_PATH ||
    pathname.startsWith(`${MCP_PATH}/`) ||
    pathname === '/authorize' ||
    pathname.startsWith('/oauth/') ||
    pathname.startsWith('/.well-known/oauth-')
  );
}

export async function agents(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  const url = new URL(request.url);
  const { pathname, origin } = url;
  // OAuth is over https only (or http on this computer, for `wrangler dev`).
  if (url.protocol === 'http:' && !LOOPBACK.has(url.hostname)) {
    url.protocol = 'https:';
    return Response.redirect(url.toString(), 308);
  }
  // As the API: deployed before its database is set up, none of this works.
  if (env.DB === undefined) return failure(503, 'unavailable');
  // The test hook's: the changes placed in a workbook kept in memory, with who made them.
  if (env.WORKBOOKS === 'memory' && pathname === `${MCP_PATH}/memory/changes`) {
    return json({ changes: placedChanges(url.searchParams.get('file') ?? '') });
  }
  const { authorization, resource } = serversFor(origin);
  // The endpoint and its metadata: agent links work before OAuth is set up (no KV).
  if (
    pathname === MCP_PATH ||
    pathname.startsWith(`${MCP_PATH}/`) ||
    pathname.startsWith('/.well-known/oauth-protected-resource')
  ) {
    return resource.fetch(request, env, ctx);
  }
  if (env.OAUTH_KV === undefined) return failure(503, 'unavailable');
  if (pathname === '/authorize') return authorize(request, env, env.DB);
  return authorization.fetch(request, env, ctx);
}
