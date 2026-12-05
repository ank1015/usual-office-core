// Where the agents' tools find workbooks: what they may open (the files and who may open them,
// in D1), and the workbooks themselves (a `WorkbookStore`: the workbook's Durable Object, or
// memory in tests). The tools see only `WorkbookAccess`.

import type { Envelope, Range, Workbook } from '@usual-office/core';
import type { AgentBrand, Presence } from '@usual-office/core/protocol';

import type { Env } from '../env.ts';
import { type Actor, authorOf, deviceOf, personOf, type Role } from './actor.ts';
import { memoryStore } from './memory.ts';
import { roomStore } from './room.ts';
import type { ScriptTarget, Submitted } from './submit.ts';

export type FileEntry = {
  id: string;
  name: string;
  /** The owner's email. */
  owner: string;
  /** What the agent may do in it. */
  role: Role;
  /** Milliseconds since 1970. */
  updatedAt: number;
};

/** An agent as those with the file open see it: its MCP connection or link, and its author. */
export type Agent = {
  id: string;
  author: { id: string; name: string };
  /** Claude's or ChatGPT's for sure, or neither. */
  brand?: AgentBrand | undefined;
};

/** Where an agent is, for those with the file open: its room's `agentPresence`. */
export type AgentPresence = Agent & { presence: Presence; activity: 'read' | 'write' };

/** The most placed changes a stale script can catch up with in one submission. */
export const MAX_SINCE = 1000;

/** A workbook the agent may open. */
export interface OpenWorkbook extends ScriptTarget {
  readonly file: FileEntry;
  /** Reads the workbook as its order has placed it now, with its version (changes placed). */
  read<T>(look: (workbook: Workbook, version: number) => T): Promise<T>;
  /** Shows those with the file open the agent's cursor where it read. */
  readAt(sheet: string, ranges: Range[]): Promise<void>;
}

/** A tab, as a list of files gives it. */
export type TabEntry = { name: string; kind: 'sheet' | 'page' | 'doc' };

/** A new file: its ID given (a script's, which it knew before the file was made), its content. */
export type NewFile = { id?: string; content?: string };

export interface WorkbookAccess {
  /** The files the agent may open. */
  list(actor: Actor): Promise<FileEntry[]>;
  /** The tabs of a file `list` gave. */
  tabs(file: string): Promise<TabEntry[]>;
  /**
   * A new workbook, owned by the person the agent acts for: empty, or the content given (a
   * workbook's file). Not with an agent link.
   */
  create(actor: Actor, name: string, file?: NewFile): Promise<FileEntry>;
  /** The file, if it exists and the agent may open it: undefined either way, so as not to say which. */
  open(actor: Actor, file: string): Promise<OpenWorkbook | undefined>;
}

/** The workbooks themselves, by file ID. */
export interface WorkbookStore {
  /** Makes the workbook for a file just added: empty, or from a workbook's file. */
  create(file: string, content?: string): Promise<void>;
  /** Its tabs, in order. */
  tabs(file: string): Promise<TabEntry[]>;
  /** Reads the workbook as placed now, with how many changes are placed (its version). */
  read<T>(file: string, look: (workbook: Workbook, version: number) => T): Promise<T>;
  submit(file: string, envelope: Envelope, base: number, agent: Agent): Promise<Submitted>;
  /** The changes placed after `version`, in order: at most `MAX_SINCE`, the first ones. */
  since(file: string, version: number): Promise<Envelope[]>;
  presence(file: string, agent: AgentPresence): Promise<void>;
}

/** The access the Worker gives its tools: memory with the test hook, else the rooms. */
export function accessFor(env: Env, db: D1Database): WorkbookAccess {
  return serverAccess(db, storeFor(env));
}

/** Where the agents' workbooks are: memory with the test hook, else the rooms. */
export function storeFor(env: Env): WorkbookStore {
  return env.WORKBOOKS === 'memory' ? memoryStore : roomStore(env);
}

type FileRow = { id: string; name: string; owner: string; role: Role; updated_at: number };

function entry(row: FileRow): FileEntry {
  return {
    id: row.id,
    name: row.name,
    owner: row.owner,
    role: row.role,
    updatedAt: row.updated_at,
  };
}

/** The agent as those with a file open see it: as its changes are credited. */
function agentOf(actor: Actor): Agent {
  const author = authorOf(actor);
  return {
    id: deviceOf(actor),
    author: { id: author.id, name: author.name },
    ...(actor.kind === 'person' && actor.brand !== undefined ? { brand: actor.brand } : {}),
  };
}

/**
 * Access as the files' tables of migration 0001 say: a person's own files (edit), and those
 * shared with their account (`file_access`, its role); an agent link, its one file and role.
 */
export function serverAccess(db: D1Database, store: WorkbookStore): WorkbookAccess {
  async function find(actor: Actor, file: string): Promise<FileEntry | undefined> {
    if (actor.kind === 'link') {
      if (file !== actor.file) return undefined;
      const row = await db
        .prepare(
          `SELECT files.id, files.name, accounts.email AS owner, ?2 AS role, files.updated_at
           FROM files JOIN accounts ON accounts.id = files.owner_id WHERE files.id = ?1`,
        )
        .bind(file, actor.role)
        .first<FileRow>();
      return row === null ? undefined : entry(row);
    }
    const row = await db
      .prepare(
        `SELECT files.id, files.name, accounts.email AS owner, files.updated_at,
                CASE WHEN files.owner_id = ?2 THEN 'edit' ELSE file_access.role END AS role
         FROM files JOIN accounts ON accounts.id = files.owner_id
         LEFT JOIN file_access ON file_access.file_id = files.id AND file_access.account_id = ?2
         WHERE files.id = ?1 AND (files.owner_id = ?2 OR file_access.role IS NOT NULL)`,
      )
      .bind(file, actor.account.id)
      .first<FileRow>();
    return row === null ? undefined : entry(row);
  }

  return {
    async list(actor) {
      if (actor.kind === 'link') {
        const one = await find(actor, actor.file);
        return one === undefined ? [] : [one];
      }
      const { results } = await db
        .prepare(
          `SELECT files.id, files.name, accounts.email AS owner, files.updated_at,
                  CASE WHEN files.owner_id = ?1 THEN 'edit' ELSE file_access.role END AS role
           FROM files JOIN accounts ON accounts.id = files.owner_id
           LEFT JOIN file_access ON file_access.file_id = files.id AND file_access.account_id = ?1
           WHERE files.owner_id = ?1 OR file_access.role IS NOT NULL
           ORDER BY files.updated_at DESC`,
        )
        .bind(actor.account.id)
        .all<FileRow>();
      return results.map(entry);
    },

    tabs: (file) => store.tabs(file),

    async create(actor, name, file = {}) {
      if (actor.kind === 'link')
        throw new Error('An agent link opens one file: it cannot make files.');
      const person = personOf(actor);
      const id = file.id ?? crypto.randomUUID();
      // The workbook first: a file is listed only once there is one.
      await store.create(id, file.content);
      const now = Date.now();
      await db
        .prepare(
          'INSERT INTO files (id, owner_id, name, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?4)',
        )
        .bind(id, person.id, name, now)
        .run();
      return { id, name, owner: person.email, role: 'edit', updatedAt: now };
    },

    async open(actor, file) {
      const found = await find(actor, file);
      if (found === undefined) return undefined;
      return {
        file: found,
        read: (look) => store.read(found.id, look),
        since: (version) => store.since(found.id, version),
        async submit(envelope, base) {
          if (found.role !== 'edit') {
            return {
              placed: false,
              code: 'view_only',
              message: 'This agent may only view this file.',
            };
          }
          const submitted = await store.submit(found.id, envelope, base, agentOf(actor));
          if (submitted.placed) {
            await db
              .prepare('UPDATE files SET updated_at = ?2 WHERE id = ?1')
              .bind(found.id, Date.now())
              .run();
          }
          return submitted;
        },
        async readAt(sheet, ranges) {
          const last = ranges.at(-1);
          if (last === undefined) return;
          await store.presence(found.id, {
            ...agentOf(actor),
            presence: { sheet, ranges, active: { row: last.startRow, col: last.startCol } },
            activity: 'read',
          });
        },
      };
    },
  };
}
