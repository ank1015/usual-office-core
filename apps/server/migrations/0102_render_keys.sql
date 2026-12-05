-- Keys for render_page (decision 0024): the address the server's browser opens shows one page
-- of one file, read only, for a minute. Made after the agent was found to be allowed to read the
-- file; only the SHA-256 of the key is kept. A key past its time is refused, and taken out when
-- the next one is made.
CREATE TABLE render_keys (
  key_hash TEXT PRIMARY KEY,
  file_id TEXT NOT NULL REFERENCES files (id) ON DELETE CASCADE,
  -- The page's tab ID: the address shows it alone.
  page_id TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);

CREATE INDEX render_keys_by_expiry ON render_keys (expires_at);
