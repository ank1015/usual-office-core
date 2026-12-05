-- Files on the server, shared: the tables of 0001 put to use, and what they lacked. A file's
-- workbook is not here but in its room (a Durable Object, src/rooms); here is who may open it.
--
-- - `files`: one row per file on the server, under its owner.
-- - `file_access`: an account other than the owner that may open it, and its role. (Links are
--   not given rows here: a link's role is its own, in `links`.)
-- - `links`: a file's links. All of one file's links have one role and are on or off together
--   (the Share dialog has one link setting); there can be more than one, as a link's token is
--   shown only when it is made (only its hash is kept), and a device that does not have it
--   makes another to copy.

-- An address invited to a file before it has an account: when an account of that address
-- signs in, its invitations become its access (`file_access`).
CREATE TABLE invitations (
  file_id TEXT NOT NULL REFERENCES files (id) ON DELETE CASCADE,
  -- Trimmed and lower-cased, as accounts keep it.
  email TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('view', 'edit')),
  invited_by TEXT NOT NULL REFERENCES accounts (id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (file_id, email)
);

CREATE INDEX invitations_by_email ON invitations (email);

-- Someone who opened a link, under the name they typed: the browser holds a random token in a
-- cookie of the file's (`__Host-guest-<file id>`), and only its SHA-256 is kept here. It works
-- while its link does: turned off, the guest is refused; removed, the guest goes with it.
CREATE TABLE guests (
  token_hash TEXT PRIMARY KEY,
  -- As changes are credited to them (`guest:<uuid>`).
  id TEXT NOT NULL UNIQUE,
  link_id TEXT NOT NULL REFERENCES links (id) ON DELETE CASCADE,
  file_id TEXT NOT NULL REFERENCES files (id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);

CREATE INDEX guests_by_link ON guests (link_id);

CREATE INDEX guests_by_file ON guests (file_id);

-- Who has access to a file, for its Share dialog.
CREATE INDEX file_access_by_file ON file_access (file_id);
