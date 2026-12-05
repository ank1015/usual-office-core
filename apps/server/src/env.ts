// What the Worker is given by Cloudflare (wrangler.jsonc, and the deploy's config made by
// scripts/deploy-config.ts).

import type { WorkbookRoom } from './rooms/room.ts';

export interface Env {
  /** The app's built files (apps/web/dist). */
  ASSETS: Fetcher;
  /** Accounts and sessions. Absent until the database is set up: the API then answers 503. */
  DB?: D1Database;
  /** The workbooks' rooms: a Durable Object per file on the server (src/rooms). */
  ROOMS: DurableObjectNamespace<WorkbookRoom>;
  /** Cloudflare's Email Service, which sends the codes. Absent in local runs and tests. */
  EMAIL?: SendEmail;
  /** The address codes are sent from, on the domain set up for sending. */
  EMAIL_FROM?: string;
  /**
   * `on` only in local runs and tests (`--var DEV_CODES:on`): with no EMAIL, a code is
   * returned by /api/auth/start instead of sent. Never set in a deploy.
   */
  DEV_CODES?: string;
  /**
   * The OAuth provider's grants, tokens and clients (agents signing in, decision 0014). Absent
   * until it is set up: then agents can only use agent links.
   */
  OAUTH_KV?: KVNamespace;
  /**
   * `memory` only in local runs and tests: the agents' workbooks are kept in this Worker's
   * memory (src/mcp/memory.ts) instead of the workbooks' Durable Objects. Never set in a deploy.
   */
  WORKBOOKS?: string;
}
