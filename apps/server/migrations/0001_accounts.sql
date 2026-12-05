-- Accounts, signing in with a one-time code, and the tables sharing will use. Times are
-- milliseconds since 1970 (UTC). IDs are random UUIDs, made by the Worker.
--
-- A migration is never edited once it is on main: a change is a new file, applied after it.

CREATE TABLE accounts (
  id TEXT PRIMARY KEY,
  -- Trimmed and lower-cased: one account per address.
  email TEXT NOT NULL UNIQUE,
  created_at INTEGER NOT NULL
);

-- A signed-in browser. The cookie holds a random token; only its SHA-256 is kept here, so the
-- table cannot sign anyone in.
CREATE TABLE sessions (
  token_hash TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts (id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  -- Moved 30 days on as the session is used.
  expires_at INTEGER NOT NULL
);

CREATE INDEX sessions_by_account ON sessions (account_id);

-- The code sent to an address. One at a time per address: sending another replaces it.
CREATE TABLE one_time_codes (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  -- SHA-256 of the row's id and the code.
  code_hash TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  -- Tries so far; at the limit the code is removed.
  attempts INTEGER NOT NULL DEFAULT 0
);

-- How many times something was done in the current window, per key (`start:email:…`,
-- `start:ip:…`, `verify:ip:…`).
CREATE TABLE rate_limits (
  key TEXT PRIMARY KEY,
  window_start INTEGER NOT NULL,
  count INTEGER NOT NULL
);

-- Not used yet: files kept on the server, who may open them, and links to them.

CREATE TABLE files (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL REFERENCES accounts (id),
  name TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE INDEX files_by_owner ON files (owner_id);

-- A link to a file, which opens it without an account. Only the SHA-256 of its token is kept.
CREATE TABLE links (
  id TEXT PRIMARY KEY,
  token_hash TEXT NOT NULL UNIQUE,
  file_id TEXT NOT NULL REFERENCES files (id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('view', 'edit')),
  enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
  created_by TEXT NOT NULL REFERENCES accounts (id),
  created_at INTEGER NOT NULL
);

CREATE INDEX links_by_file ON links (file_id);

-- Who may open a file other than its owner: an account, or a link.
CREATE TABLE file_access (
  file_id TEXT NOT NULL REFERENCES files (id) ON DELETE CASCADE,
  account_id TEXT REFERENCES accounts (id) ON DELETE CASCADE,
  link_id TEXT REFERENCES links (id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('view', 'edit')),
  created_at INTEGER NOT NULL,
  CHECK ((account_id IS NULL) <> (link_id IS NULL))
);

CREATE UNIQUE INDEX file_access_by_account ON file_access (file_id, account_id)
WHERE
  account_id IS NOT NULL;

CREATE UNIQUE INDEX file_access_by_link ON file_access (file_id, link_id)
WHERE
  link_id IS NOT NULL;

CREATE INDEX file_access_of_account ON file_access (account_id)
WHERE
  account_id IS NOT NULL;
