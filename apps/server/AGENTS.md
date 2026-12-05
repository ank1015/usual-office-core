# apps/server: the server

One Cloudflare Worker (decision `docs/decisions/0010-server.md`). Cloudflare serves the built
app (`../web/dist`) as static files; only `/api`, and what agents use (`/mcp`, `/authorize`,
`/oauth/*`, `/.well-known/oauth-*`: decision `0014-agents-signing-in.md`), run this code.
Accounts, sessions, codes, files, who may open them and links are in D1; each file's workbook
is in its room, a Durable Object running the engine (`docs/decisions/0013-rooms-and-sharing.md`);
the OAuth provider's clients, grants and tokens in KV.

| File               | What it is                                                                     |
| ------------------ | ------------------------------------------------------------------------------ |
| `src/index.ts`     | The Worker: the API's routes.                                                  |
| `src/auth.ts`      | Signing in with a code, sessions, signing out; the limits.                     |
| `src/mail.ts`      | Sending a code (Cloudflare's Email Service), and the test hook.                |
| `src/rateLimit.ts` | Counts per key in fixed windows, in D1.                                        |
| `src/files/`       | Files on the server, sharing and links: their routes, and who may do what.     |
| `src/rooms/`       | A file's room (`WorkbookRoom`): the engine, the order of changes, presence.    |
| `src/oauth/`       | OAuth for MCP clients: the provider, its routes, the sign-in and consent page. |
| `src/mcp/`         | The MCP endpoint: `run` and its sandbox, agent links, `access.ts`.             |
| `src/render/`      | Preview links' keys (`page.preview()`), and `GET /api/render/:key`.            |
| `migrations/`      | The database's tables, applied in order by wrangler. The users' data.          |
| `wrangler.jsonc`   | The Worker, for local runs and tests: a local database, no email.              |
| `deploy-config.ts` | Makes the deploy's config from it, with what is set up on Cloudflare.          |
| `test/`            | The routes' tests: the Worker in workerd, through wrangler's test harness.     |
| `e2e/`             | Browser tests of the app served by `wrangler dev` with the API.                |

## The API

Every answer is JSON and `Cache-Control: no-store`; a refusal is `{ "error": "<code>" }`, with
a code the app matches on (`src/http.ts`), which never changes once shipped.

| Route                            | Takes                  | Gives                                                    |
| -------------------------------- | ---------------------- | -------------------------------------------------------- |
| `POST /api/auth/start`           | `{email}`              | `{ok}`: a code is sent. 400, 429 (`Retry-After`), 503.   |
| `POST /api/auth/verify`          | `{email, code}`        | `{account}` and the session cookie. 400, 401, 429.       |
| `GET /api/me`                    | the cookie             | `{account}`, or 401 `signed_out`.                        |
| `POST /api/auth/sign-out`        | the cookie             | `{ok}`, and the cookie cleared.                          |
| `GET /api/agents`                | the cookie             | `{agents: [{id, name, kind, connectedAt, lastUsedAt}]}`. |
| `POST /api/agents/tokens/create` | `{name?}`              | `{agent, token, endpoint}`, 201: an agent token. 400.    |
| `POST /api/agents/revoke`        | `{id}`                 | `{ok}`: the agent is refused at once. 404.               |
| `GET /api/agent-links`           | `?file=`               | `{links}` of a file of the account's own. 404.           |
| `POST /api/agent-links/create`   | `{file, role, label?}` | `{link, token, endpoint}`, 201. 400, 404.                |
| `POST /api/agent-links/revoke`   | `{id}`                 | `{ok}`. 404.                                             |
| `GET /api/render/:key`           | the key; no cookie     | `{page, version, file}`: a preview link's view. 404.     |

Agents' addresses (`src/oauth/route.ts`), outside `/api`, each also in `run_worker_first`:
`/mcp` (MCP's streamable HTTP; a bearer token: OAuth's, an agent token's `uot_…`, or an agent link's `uoa_…`), its
metadata `/.well-known/oauth-protected-resource/mcp`, and OAuth's: `/.well-known/oauth-authorization-server`,
`/oauth/register`, `/authorize`, `/oauth/token` (tokens and revocation). The tools and how to
add the endpoint to Claude are in `docs/server.md`.

Files and sharing (`src/files/routes.ts`; signed in unless said; 404 for a file one may not
open, as for none; 403 for a role that may not):

| Route                               | Takes                               | Gives                                                        |
| ----------------------------------- | ----------------------------------- | ------------------------------------------------------------ |
| `GET /api/files`                    |                                     | `{files}`: owned and shared, each `{id, name, role, owner…}` |
| `POST /api/files`                   | `{name, content, changes?}`         | 201 `{file}`: a backup, its room started. 413, 422.          |
| `GET /api/files/:id`                |                                     | `{file}`                                                     |
| `POST /api/files/:id/rename`        | `{name}`                            | `{file}`. Owner or editor.                                   |
| `POST /api/files/:id/delete`        |                                     | `{ok}`. Owner. The room's storage goes too.                  |
| `GET /api/files/:id/versions`       |                                     | `{versions}`: `{seq, at, size}`, newest first.               |
| `GET /api/files/:id/versions/:seq`  |                                     | `{version}`: `{seq, at, file}`.                              |
| `GET /api/files/:id/history`        | `?before&limit&sheet&range`; guests | A `HistoryPage` (`packages/core/src/history.ts`). 400, 503.  |
| `GET /api/files/:id/socket`         | WebSocket; the cookie, or a guest's | The room (`packages/core/src/protocol.ts`).                  |
| `GET /api/files/:id/sharing`        |                                     | `{owner, people, link?}`: `link` for the owner only.         |
| `POST /api/files/:id/invite`        | `{email, role}`                     | The sharing. Owner.                                          |
| `POST /api/files/:id/access`        | `{email, role}` (`null` removes)    | The sharing. Owner.                                          |
| `POST /api/files/:id/link`          | `{enabled, role}`                   | The sharing, and `path` when the link is made. Owner.        |
| `POST /api/files/:id/link/token`    |                                     | `{path}`: another token of the link, to copy. Owner.         |
| `POST /api/files/:id/link/revoke`   |                                     | The sharing, with no link. Owner.                            |
| `POST /api/links/open` (no account) | `{token, name}`                     | `{file, role, author}` and the guest's cookie. 404, 429.     |

A room's RPC, for the Worker (by file ID, `env.ROOMS`): `create(fileId, content, changes)`,
`versions()`, `version(seq)`, `history(query)` (a page, or `pending` once it worked out what some
older changes did: asked again until it gives one), `head()`, `snapshot()` (the workbook's file at
the head, for an agent to read), `tabs()` (each tab's name and kind, for an agent's list of files), `applyAsAgent(envelope, agent?)` (placed at the head and sent to
every device, after the Worker checked access and set the author: `{placed, seq}` or
`{placed: false, code, message}`; with `agent`, `{id, author}`, then where it wrote, sent as the
agent's `peer`), `agentPresence({id, author, presence, activity})` (where an agent's script opened it,
sent to every device as a `peer`), `setAccess(audience, role)` and `destroy()`.

The socket: signed out it says `denied` (`signed_out`), without access `denied` (`no_access`),
and closes with 4003. The room closes with 1008 for what is not the protocol, 1013 for an
engine newer than the server's, 4009 for a copy ahead of the order (connect again afresh).

Presence on the socket (decision `0018-presence.md`, `src/rooms/presence.ts`): after `welcome`
the device is sent `peers` (every other device welcomed, and agents active in the last minute),
and the others a `peer` for it. Its `presence` (checked: a sheet, 1 to 50 ranges inside a sheet,
the active cell, a pointer's fractions 0 to 1; else 1008) is kept in its attachment and sent to
every other device as `peer` with its connection's `id`, author and `person` or `guest`, never
back to it; more than 20 a second (past a burst of 20) are dropped. A connection gone, the others
are sent `peer_left`. An agent's peer (`kind: 'agent'`, `activity`), from its scripts, is kept in
`agent_peers` and dropped, with `peer_left`, after a minute with no script there (an alarm, while a
device is there to be told).

## Rules

- **Only JSON from this site's own pages.** A POST is read only as `application/json`, and one
  whose `Origin` is another site is refused: with the SameSite cookie, that is what stops
  another site acting for a signed-in person.
- **Nothing that signs anyone in is kept as it is.** Codes, session tokens, link tokens and
  guests' tokens are kept as SHA-256 hashes; codes are compared in constant time, tokens looked
  up by their hash.
- **A room trusts only the Worker.** It takes who is connecting from the identity the Worker
  found (`X-Room-Identity`), after checking the session or the guest against D1; nothing else
  reaches a Durable Object. A change of access tells the room (`setAccess`), which tells or
  closes the connections it is for.
- **A room's storage is the users' data**, as D1 is: its tables change only with an upgrade
  that reads every earlier shape. A Durable Object class is added, renamed or removed only by a
  new entry in `migrations` of `wrangler.jsonc`, never by editing one.
- **A count that limits is changed in the statement that reads it** (`UPDATE … RETURNING`), so
  that requests at the same time cannot all slip under it.
- **Migrations are the users' data.** One on `main` is never edited; a change is a new file.
  It must work with the code already deployed: CI applies it, then deploys the code.
- **No code is ever returned by a Worker that can send email.** The test hook (`DEV_CODES=on`)
  works only with no email binding, and is never in a deploy's config.
- The app works with no server: a route the app calls fails as the network does when the
  server is not there (`vite preview`, offline), and the app shows it as such.
- **An agent acts for a person** (decision 0009): every change it makes is one envelope whose
  author is the agent, named for the person (`authorOf`, `src/mcp/actor.ts`), submitted through
  `WorkbookAccess`; never a workbook changed another way. A tool refuses with a tool error that
  says why, never by throwing what the engine said away.
- **Who may act is D1's**: a connected agent's row (`agent_connections`) is checked on every
  request, whatever KV still holds, so Revoke is immediate.
- **`WORKBOOKS=memory` is a test hook**, like `DEV_CODES`: agents' workbooks in the Worker's
  memory. Never in a deploy's config.

## Recipes

**Add a route**: its function (in `src/auth.ts`, or a file of its own), its entry in `ROUTES`
(`src/index.ts`), its tests in `test/`, and its row above.

**Add a table or column**: a new file in `migrations/`, `NNNN_what.sql`; the tests apply it.

**Add to what agents can do**: a method of the scripts' API, in `packages/sdk` (`api.d.ts`, its
handle and its host); the MCP keeps its one tool, `run` (decision 0027). What only the Worker
can do (as `workbooks.*`, which reach D1 and the rooms, and `page.preview`, which keeps a key in
D1) is an async method in `src/mcp/run.ts`. Its tests are scripts, in `test/mcp.test.ts`
(`script()` in `test/agents.ts`; preview links' in `test/render.test.ts`); the sandbox's own are
`test/sandbox.test.ts`, in Node, with small limits.

**Test a room**: `test/rooms.ts` has a `Device`, a WebSocket to the Worker that speaks the
protocol, and `server.hibernate(file)` puts a room away as Cloudflare does; see
`test/rooms.test.ts`. A `Device` keeps presence messages apart (`presence(type)`,
`unreadPresence`), so tests of changes read as if there were none; see `test/presence.test.ts`.

**Run it**: `pnpm build`, then `pnpm --filter @usual-office/server dev` (http://localhost:8787,
a local database, codes in the answer to `/api/auth/start`, `/mcp`). Its tests: `pnpm vitest
run apps/server` and `pnpm playwright test --project server`. The Worker imports the engine's
wasm (`packages/core/wasm`), so build it first (`pnpm build`). OAuth needs https or a loopback
address: the harness answers over http, so agents' tests start the server with
`origin: AGENT_ORIGIN` (`http://localhost`).
