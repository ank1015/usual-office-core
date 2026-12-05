-- Preview links (`page.preview()` in a script, the app's render view): a key now lasts an hour,
-- and says which agent made it, so that every load checks that the agent may still open the
-- file (a connection revoked, an agent link deleted, the file no longer shared: the key is
-- refused).
--
-- Keys made before this lasted a minute, and say no agent: they go.
DELETE FROM render_keys;

-- The agent, as its changes name their device (`deviceOf`, src/mcp/actor.ts): `agent:<its
-- connection's ID>` or `link:<its agent link's ID>`. '' only for a key made by the code deployed
-- before this, between this migration and the deploy after it: no agent, so refused.
ALTER TABLE render_keys ADD COLUMN actor TEXT NOT NULL DEFAULT '';
