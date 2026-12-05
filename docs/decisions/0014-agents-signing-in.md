# 0014: Agents sign in with OAuth 2.1 on the Worker, or hold an agent link to one file

This builds the agents of 0009 ("an agent acts for a person") on the server of 0010.

**Decided.**

- **The Worker is the OAuth authorization server and its one protected resource,** the MCP
  endpoint `/mcp`, with Cloudflare's `@cloudflare/workers-oauth-provider`: protected resource
  metadata (RFC 9728) and authorization server metadata (RFC 8414), dynamic client registration
  (RFC 7591) and Client ID Metadata Documents, PKCE with S256 only, refresh tokens that rotate,
  revocation (RFC 7009), the issuer in the redirect (RFC 9207). It is what MCP's authorization
  asks of a server (revision 2026-07-28; older clients work too). The issuer is the address the
  request came to: usualoffice.com, a preview, `wrangler dev` on localhost.
- **Signing in is the app's own:** the authorization page asks for the email and the code, with
  the app's API (`/api/auth/start`, `/api/auth/verify`), which leaves the person signed in to the
  app in that browser too. Then a consent page names the client ("Claude wants to view and edit
  your workbooks"), whether that name is checked (a metadata document's domain) or self-given,
  where its access goes and a warning when that is an app on this computer, with Allow and Deny.
  Server-made HTML in Excel's dialog style, never framed, with only its own script.
- **One scope, `workbooks`:** what the person can open, to view and edit as they can. A token is
  for this server's `/mcp` only.
- **Who is connected is kept in D1 too** (`agent_connections`): the provider keeps clients,
  grants and tokens in KV, as hashes, and a grant carries the ID of its row. Every request to
  `/mcp` checks the row, so Revoke (Connected agents, in the account menu) stops an agent at
  once; the grant and its tokens are then removed from KV.
- **An agent link** is a random token for one file (view or edit), `uoa_…`, kept as its SHA-256,
  that any MCP client sends as its bearer token. The file's owner makes and stops it; it is
  checked in D1 alone, so it works without KV. It cannot make files.
- **An agent's change is credited to it and its person:** the envelope's author is the agent
  (`agent:<connection>` or `link:<link>`) with the name "Claude (for sam@example.com)", and the
  same ID is its device, whose changes are counted in D1. Its own ID, not the person's, so that
  the person's undo is not the agent's. Its time is UTC: an agent has no time zone.
- **The MCP endpoint is the official TypeScript SDK's**, served statelessly (each request its own
  server), which suits a Worker: nothing is kept between requests.

**Why.**

- The provider is maintained with the MCP spec and Cloudflare's runtime, and gets right what is
  easy to get wrong (redirect checks, PKCE, rotation, CIMD fetched safely); writing it again on D1
  would be a second, untested copy of the same rules.
- Reusing the app's sign-in means there is still one way to sign in, with its limits, and no
  password; the consent page is the only new page.
- KV is eventually consistent (0010 chose D1 for sessions for this reason). Checking the row in
  D1 on each request makes revoking immediate and the list exact, and costs one query that is
  needed anyway (the person's email, for the credit).
- An agent link needs no account on the agent's side and works in any MCP client, including
  those without OAuth.

**Not chosen.**

- **Our own OAuth server on D1:** see Why.
- **An account per agent, or API keys per person:** an agent acts for a person (0009); a key
  that reaches all of a person's files and lives until revoked is what OAuth's short tokens avoid.
- **Scopes per file or for viewing only:** one scope is what the consent page can say plainly.
  Agent links give one file, or viewing only.
- **Remembering consent:** every connection asks, so the person always sees what is connecting.

**What it means.**

- The routes, the setup on Cloudflare (a KV namespace, `OAUTH_KV_ID`) and how to add the endpoint
  to Claude are in `docs/server.md` and `apps/server/AGENTS.md`.
- Until the workbooks' Durable Objects have the methods `src/mcp/room.ts` lists, the tools work on
  workbooks kept in memory only with the test hook (`WORKBOOKS=memory`); deployed, they say the
  server's workbooks aren't available yet.
