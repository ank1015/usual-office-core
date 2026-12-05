-- Agents working on workbooks through MCP (decisions 0009 and 0014): an agent has no account
-- of its own. It acts for a person who connected it (OAuth: signed in with their code, then
-- allowed it), or with an agent link to one file. Numbered 0100 so that the migrations of
-- files and sharing, written at the same time, come before it.
--
-- A migration is never edited once it is on main: a change is a new file, applied after it.

-- An agent a person allowed (an OAuth grant). Its tokens are the OAuth provider's, in KV; this
-- row is what says it is still allowed: every request checks it, so removing it stops the agent
-- at once, and the person's list of connected agents is read from here.
CREATE TABLE agent_connections (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts (id) ON DELETE CASCADE,
  -- The OAuth client: its ID, and the name it gave (or its metadata document's), as shown.
  client_id TEXT NOT NULL,
  client_name TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  -- Moved on at most once a minute as the agent is used.
  last_used_at INTEGER,
  -- Changes it has made: the count in its envelopes.
  changes INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX agent_connections_by_account ON agent_connections (account_id);

-- A token for one file, view or edit, that any MCP client can use as a bearer token. Made and
-- revoked by the file's owner. Only the SHA-256 of the token is kept.
CREATE TABLE agent_links (
  id TEXT PRIMARY KEY,
  token_hash TEXT NOT NULL UNIQUE,
  file_id TEXT NOT NULL REFERENCES files (id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('view', 'edit')),
  -- What the owner called it; its changes are credited to it, for the owner.
  label TEXT NOT NULL,
  created_by TEXT NOT NULL REFERENCES accounts (id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  last_used_at INTEGER,
  changes INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX agent_links_by_file ON agent_links (file_id);
