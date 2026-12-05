// Who an MCP request acts for (decision 0009: an agent has no account; it acts for a person).
// Either an agent the person connected, through OAuth or with an agent token they made (0032),
// which reaches what the person can, or an agent link, which reaches one file, to view or edit.

import type { Author } from '@usual-office/core';
import type { AgentBrand } from '@usual-office/core/protocol';

import { sha256Hex } from '../crypto.ts';

export type Role = 'view' | 'edit';
export type Person = { id: string; email: string };

export type Actor =
  | {
      kind: 'person';
      /** The connection (src/oauth/connections.ts). */
      connection: string;
      /** The client's name, as it registered or its metadata document says ("Claude"). */
      client: string;
      /** Claude's or ChatGPT's for sure (src/oauth/brand.ts), or neither. */
      brand?: AgentBrand | undefined;
      account: Person;
    }
  | {
      kind: 'link';
      link: string;
      file: string;
      role: Role;
      /** What the owner called the link ("Claude", or "Agent"). */
      label: string;
      /** The file's owner, who made the link: the agent acts for them. */
      owner: Person;
    };

/** An agent link's token: a prefix, so it is told from the OAuth provider's at a glance. */
export const LINK_PREFIX = 'uoa_';

export function isLinkToken(token: string): boolean {
  return token.startsWith(LINK_PREFIX);
}

/** An agent token's (decision 0032): a connection a person made without OAuth. */
export const TOKEN_PREFIX = 'uot_';

export function isAgentToken(token: string): boolean {
  return token.startsWith(TOKEN_PREFIX);
}

/** `last_used_at` is moved on at most this often, not at every request. */
const TOUCH_EVERY = 60_000;

type LinkRow = {
  id: string;
  file_id: string;
  role: Role;
  label: string;
  last_used_at: number | null;
  owner_id: string;
  email: string;
};

/** An agent link, by its token's hash or its ID, while its file is still its maker's. */
function linkRow(db: D1Database, by: 'token_hash' | 'id', value: string): Promise<LinkRow | null> {
  return db
    .prepare(
      `SELECT agent_links.id, agent_links.file_id, agent_links.role, agent_links.label,
              agent_links.last_used_at, accounts.id AS owner_id, accounts.email
       FROM agent_links
       JOIN files ON files.id = agent_links.file_id AND files.owner_id = agent_links.created_by
       JOIN accounts ON accounts.id = agent_links.created_by
       WHERE agent_links.${by} = ?1`,
    )
    .bind(value)
    .first<LinkRow>();
}

function linkActor(row: LinkRow): Actor {
  return {
    kind: 'link',
    link: row.id,
    file: row.file_id,
    role: row.role,
    label: row.label,
    owner: { id: row.owner_id, email: row.email },
  };
}

type ConnectionRow = {
  id: string;
  client_name: string;
  brand: AgentBrand | null;
  last_used_at: number | null;
  account_id: string;
  email: string;
};

/** A connection, by its ID or (an agent token's) its token's hash. */
function connectionRow(
  db: D1Database,
  by: 'id' | 'token_hash',
  value: string,
): Promise<ConnectionRow | null> {
  return db
    .prepare(
      `SELECT agent_connections.id, agent_connections.client_name, agent_connections.brand,
              agent_connections.last_used_at, accounts.id AS account_id, accounts.email
       FROM agent_connections JOIN accounts ON accounts.id = agent_connections.account_id
       WHERE agent_connections.${by} = ?1`,
    )
    .bind(value)
    .first<ConnectionRow>();
}

function connectionActor(row: ConnectionRow): Actor {
  return {
    kind: 'person',
    connection: row.id,
    client: row.client_name,
    ...(row.brand === null ? {} : { brand: row.brand }),
    account: { id: row.account_id, email: row.email },
  };
}

export async function actorOfLink(db: D1Database, token: string): Promise<Actor | undefined> {
  const row = await linkRow(db, 'token_hash', await sha256Hex(token));
  if (row === null) return undefined;
  await touch(db, 'agent_links', row.id, row.last_used_at);
  return linkActor(row);
}

export async function actorOfConnection(db: D1Database, id: string): Promise<Actor | undefined> {
  const row = await connectionRow(db, 'id', id);
  if (row === null) return undefined;
  await touch(db, 'agent_connections', row.id, row.last_used_at);
  return connectionActor(row);
}

/** An agent token's connection, while it is not revoked: it acts as one made with OAuth. */
export async function actorOfToken(db: D1Database, token: string): Promise<Actor | undefined> {
  const row = await connectionRow(db, 'token_hash', await sha256Hex(token));
  if (row === null) return undefined;
  await touch(db, 'agent_connections', row.id, row.last_used_at);
  return connectionActor(row);
}

/**
 * The agent a device names (`deviceOf`'s `agent:<connection>` or `link:<agent link>`), while it
 * is still allowed: its connection not revoked, its link not deleted. Not counted as the agent's
 * use (`last_used_at`): what asks is a browser with its preview link, not the agent.
 */
export async function actorOfDevice(db: D1Database, device: string): Promise<Actor | undefined> {
  const [, kind, id] = /^(agent|link):(.+)$/.exec(device) ?? [];
  if (id === undefined) return undefined;
  if (kind === 'link') {
    const row = await linkRow(db, 'id', id);
    return row === null ? undefined : linkActor(row);
  }
  const row = await connectionRow(db, 'id', id);
  return row === null ? undefined : connectionActor(row);
}

async function touch(
  db: D1Database,
  table: 'agent_links' | 'agent_connections',
  id: string,
  last: number | null,
) {
  const now = Date.now();
  if (last !== null && now - last < TOUCH_EVERY) return;
  await db.prepare(`UPDATE ${table} SET last_used_at = ?2 WHERE id = ?1`).bind(id, now).run();
}

/** Whom the agent acts for. */
export function personOf(actor: Actor): Person {
  return actor.kind === 'person' ? actor.account : actor.owner;
}

/**
 * Who its changes are credited to: the agent, for the person ("Claude (for sam@example.com)").
 * Its own ID, not the person's, so that the person's undo is not the agent's.
 */
export function authorOf(actor: Actor): Author {
  return actor.kind === 'person'
    ? { id: `agent:${actor.connection}`, name: `${actor.client} (for ${actor.account.email})` }
    : { id: `link:${actor.link}`, name: `${actor.label} (for ${actor.owner.email})` };
}

/** The device its envelopes name, which counts their changes. */
export function deviceOf(actor: Actor): string {
  return authorOf(actor).id;
}

/** How many changes the agent had made before this one, counted in D1, in one statement. */
export async function nextCount(db: D1Database, actor: Actor): Promise<number> {
  const [table, id] =
    actor.kind === 'person'
      ? (['agent_connections', actor.connection] as const)
      : (['agent_links', actor.link] as const);
  const changes = await db
    .prepare(`UPDATE ${table} SET changes = changes + 1 WHERE id = ?1 RETURNING changes`)
    .bind(id)
    .first<number>('changes');
  return (changes ?? 1) - 1;
}
