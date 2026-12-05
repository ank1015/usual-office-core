// The server: one Worker. Cloudflare serves the app's files (apps/web/dist) itself; only
// requests under /api, and the agents' (MCP and OAuth, src/oauth/route.ts), reach this code
// (`run_worker_first` in wrangler.jsonc).

import { me, signOut, start, verify } from './auth.ts';
import type { Env } from './env.ts';
import { files, isFilesPath } from './files/routes.ts';
import { failure } from './http.ts';
import { createLink, listLinks, revokeLink } from './mcp/links.ts';
import { createToken, listAgents, revokeAgent } from './oauth/connections.ts';
import { agents, isAgentPath } from './oauth/route.ts';
import { isRenderPath, renderFile } from './render/route.ts';

export { WorkbookRoom } from './rooms/room.ts';

type Route = (request: Request, env: Env, db: D1Database) => Promise<Response>;

const ROUTES: Record<string, { method: 'GET' | 'POST'; run: Route }> = {
  '/api/auth/start': { method: 'POST', run: start },
  '/api/auth/verify': { method: 'POST', run: (request, _env, db) => verify(request, db) },
  '/api/auth/sign-out': { method: 'POST', run: (request, _env, db) => signOut(request, db) },
  '/api/me': { method: 'GET', run: (request, _env, db) => me(request, db) },
  '/api/agents': { method: 'GET', run: listAgents },
  '/api/agents/revoke': { method: 'POST', run: revokeAgent },
  '/api/agents/tokens/create': { method: 'POST', run: createToken },
  '/api/agent-links': { method: 'GET', run: listLinks },
  '/api/agent-links/create': { method: 'POST', run: createLink },
  '/api/agent-links/revoke': { method: 'POST', run: revokeLink },
};

export async function api(request: Request, env: Env): Promise<Response> {
  const { pathname } = new URL(request.url);
  // Files on the server and sharing them (src/files/routes.ts, its own routes).
  if (isFilesPath(pathname)) {
    return env.DB === undefined ? failure(503, 'unavailable') : files(request, env, env.DB);
  }
  // What a preview link opens its page with (src/render/route.ts).
  if (isRenderPath(pathname)) {
    return env.DB === undefined ? failure(503, 'unavailable') : renderFile(request, env, env.DB);
  }
  const route = ROUTES[pathname];
  if (route === undefined) return failure(404, 'not_found');
  if (request.method !== route.method) {
    return failure(405, 'method_not_allowed', {}, { Allow: route.method });
  }
  // Deployed before its database is set up (docs/server.md): the app works, signing in not.
  if (env.DB === undefined) return failure(503, 'unavailable');
  return route.run(request, env, env.DB);
}

export default {
  fetch(request, env, ctx) {
    const { pathname } = new URL(request.url);
    if (pathname === '/api' || pathname.startsWith('/api/')) return api(request, env);
    if (isAgentPath(pathname)) return agents(request, env, ctx);
    return env.ASSETS.fetch(request);
  },
} satisfies ExportedHandler<Env>;
