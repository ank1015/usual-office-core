-- What agents tell the people who make Usual Office, with `feedback(message)` in a script: what
-- went wrong, what could be easier, what is missing. Read here (wrangler d1 execute), by the
-- people who make it. Kept when its agent or person goes: it is the product's, not theirs.
CREATE TABLE agent_feedback (
  id TEXT PRIMARY KEY,
  -- The agent, as its changes name their device: `agent:<connection>` or `link:<agent link>`.
  agent TEXT NOT NULL,
  -- As its changes are credited: "Claude (for sam@example.com)".
  agent_name TEXT NOT NULL,
  -- The person it acts for.
  account_id TEXT NOT NULL,
  email TEXT NOT NULL,
  message TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE INDEX agent_feedback_by_time ON agent_feedback (created_at);
