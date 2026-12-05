# 0032: A person may make an agent token, which acts for them without OAuth

This changes 0014, which chose not to give a person keys of their own ("An account per agent, or
API keys per person"). The rest of 0014 stands.

**Decided.**

- **An agent token** is a random token, `uot_…`, that a signed-in person makes in Connected
  agents (the account menu), with a name ("My agent"). Any MCP client sends it to `/mcp` as its
  bearer token (`Authorization: Bearer uot_…`), with no sign-in. It reaches what the person can,
  to view and edit as they can, and makes files, as an agent they connected with OAuth does.
- **It is a connection** (`agent_connections`), with the token's SHA-256 in `token_hash`: listed
  in Connected agents with the others, credited as they are ("My agent (for sam@example.com)"),
  counted the same, and stopped by Revoke at once. It is checked in D1 alone, so it works
  without KV.
- **The token is shown once**, when it is made, with the endpoint; only its hash is kept. It does
  not expire: it lasts until it is revoked, and the list says when it was last used.

**Why.**

- Many agents, and the scripts people write to run them, cannot do OAuth's sign-in in a browser
  (a server, a CI job, an agent framework without an OAuth client). A header they can set.
- An agent link (0014) works without OAuth too, but for one file, and cannot make files.
- Kept as a connection, it needs no second list, credit or revoke: what 0014 built for OAuth's
  agents is what a token needs.

**Not chosen.**

- **Tokens that expire:** the agents that need a token are the ones that cannot sign in again
  when it does. Revoke, and the last use shown, are the remedy, as for a connected agent.
- **Scopes (view only, some files):** an agent link is for that.
- **Showing the token again:** only its hash is kept, as for agent links and sessions.

**What it means.**

- `POST /api/agents/tokens/create {name}` gives `{agent, token, endpoint}`, 201; `GET /api/agents`
  says each agent's `kind`, `oauth` or `token`; `POST /api/agents/revoke` stops either.
- Migration `0104_agent_tokens.sql`; `src/mcp/actor.ts` (`actorOfToken`), `src/oauth/server.ts`
  (recognised by its prefix, as an agent link is), `src/oauth/connections.ts`.
