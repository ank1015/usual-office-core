-- Agent tokens (decision 0032): a token a person makes in Connected agents, which any MCP client
-- sends as its bearer token and which acts for them, as an agent they connected with OAuth does.
-- It is a connection: listed, credited, counted and revoked with the others. Only the SHA-256 of
-- the token is kept; NULL for a connection made with OAuth.
ALTER TABLE agent_connections ADD COLUMN token_hash TEXT;

CREATE UNIQUE INDEX agent_connections_by_token ON agent_connections (token_hash)
WHERE token_hash IS NOT NULL;
