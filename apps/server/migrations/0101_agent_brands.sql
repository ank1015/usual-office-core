-- Which agents are Claude's and ChatGPT's for sure (decision 0019): set when the person allows
-- one whose code goes back to claude.ai, or chatgpt.com or openai.com (src/oauth/brand.ts).
-- NULL for any other.
ALTER TABLE agent_connections ADD COLUMN brand TEXT CHECK (brand IN ('claude', 'chatgpt'));

-- Connections made before this: a client named by a metadata document on that site is that
-- site's (its callbacks are the document's, on its own site).
UPDATE agent_connections SET brand = 'claude'
WHERE client_id LIKE 'https://claude.ai/%';

UPDATE agent_connections SET brand = 'chatgpt'
WHERE client_id LIKE 'https://chatgpt.com/%' OR client_id LIKE 'https://openai.com/%';
