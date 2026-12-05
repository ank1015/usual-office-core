// Files on the server (apps/server/src/files/routes.ts): listing them, backing up a file of this
// browser's, sharing, and opening a link; and the seam the sync client connects through,
// `transportFor`, the room's WebSocket for a file. Signed out or offline, nothing here is used:
// the app works as it always has.

import { engineVersion, Workbook } from '@usual-office/core';
import type { ServerMessage, Transport } from '@usual-office/core/protocol';

import {
  keepServerCopy,
  markServerFile,
  readSheet,
  type ServerLink,
  type SheetFile,
} from '../storage.ts';
import { socketTransport, type SocketTransportOptions } from './socketTransport.ts';

export type Role = 'owner' | 'edit' | 'view';
export type ShareRole = 'view' | 'edit';

/** A file as the server lists it. */
export type ServerFile = {
  id: string;
  name: string;
  role: Role;
  /** The owner's email. */
  owner: string;
  createdAt: number;
  updatedAt: number;
};

export type Person = { email: string; role: ShareRole; pending: boolean };

/** Who has a file, and (for its owner) its link. */
export type Sharing = {
  owner: string;
  people: Person[];
  /** Only for the owner: `null` when no link was made yet. */
  link?: { enabled: boolean; role: ShareRole } | null;
};

/** What a call gave: its answer, or why not (`offline` when the network or server is not there). */
export type Answer<T> = { ok: true; value: T } | { ok: false; error: string; status: number };

async function call<T>(path: string, body?: unknown): Promise<Answer<T>> {
  if (!navigator.onLine) return { ok: false, error: 'offline', status: 0 };
  let response: Response;
  try {
    response = await fetch(path, {
      method: body === undefined ? 'GET' : 'POST',
      credentials: 'same-origin',
      headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
      body: body === undefined ? null : JSON.stringify(body),
    });
  } catch {
    // fetch fails only when the network does.
    return { ok: false, error: 'offline', status: 0 };
  }
  // Not the API's answer (no server, as under `vite preview`): as if offline.
  if (!(response.headers.get('Content-Type') ?? '').startsWith('application/json')) {
    return { ok: false, error: 'offline', status: response.status };
  }
  const value = (await response.json()) as T & { error?: string };
  if (!response.ok)
    return { ok: false, error: value.error ?? 'unavailable', status: response.status };
  return { ok: true, value };
}

export async function listServerFiles(): Promise<Answer<ServerFile[]>> {
  const answer = await call<{ files: ServerFile[] }>('/api/files');
  return answer.ok ? { ok: true, value: answer.value.files } : answer;
}

/**
 * Backs a spreadsheet up: its saved copy and the changes after it go to the server, which makes
 * a file of them; this browser's is then marked as that file, at the server's first change (0),
 * which holds them (`holds`: changes saved after are still to be sent).
 */
export async function backUp(
  file: SheetFile,
): Promise<Answer<{ file: SheetFile; server: ServerFile }>> {
  const opened = await readSheet(file.id);
  if (opened.file.kind !== 'sheet') return { ok: false, error: 'invalid_file', status: 0 };
  const saved = opened.file;
  const answer = await call<{ file: ServerFile }>('/api/files', {
    name: saved.name,
    content: saved.content,
    changes: opened.changes,
  });
  if (!answer.ok) return answer;
  const server: ServerLink = {
    id: answer.value.file.id,
    role: 'owner',
    seq: 0,
    holds: saved.lastSeq ?? saved.seq ?? 0,
  };
  return {
    ok: true,
    value: { file: await markServerFile(file.id, server), server: answer.value.file },
  };
}

export const renameServerFile = (id: string, name: string) =>
  call<{ file: ServerFile }>(`/api/files/${enc(id)}/rename`, { name });

/** Deletes a file of the account's from the server, for everyone it is shared with: its owner's. */
export const deleteServerFile = (id: string) =>
  call<{ ok: true }>(`/api/files/${enc(id)}/delete`, {});

export const getSharing = (id: string) => call<Sharing>(`/api/files/${enc(id)}/sharing`);

export const invite = (id: string, email: string, role: ShareRole) =>
  call<Sharing>(`/api/files/${enc(id)}/invite`, { email, role });

/** Changes someone's role, or (`null`) removes their access. */
export const setAccess = (id: string, email: string, role: ShareRole | null) =>
  call<Sharing>(`/api/files/${enc(id)}/access`, { email, role });

/** Turns the link on or off, with its role. Turned on the first time, it gives its address. */
export async function setLink(
  id: string,
  enabled: boolean,
  role: ShareRole,
): Promise<Answer<Sharing>> {
  const answer = await call<Sharing & { path?: string }>(`/api/files/${enc(id)}/link`, {
    enabled,
    role,
  });
  if (answer.ok && answer.value.path !== undefined) keepLinkUrl(id, onThisSite(answer.value.path));
  return answer;
}

export const revokeLink = (id: string) => {
  forgetLinkUrl(id);
  return call<Sharing>(`/api/files/${enc(id)}/link/revoke`, {});
};

const enc = encodeURIComponent;

// A link's address is given once, when it is made (the server keeps only its hash): this
// browser keeps it, to copy again. Another browser makes a link of its own to copy.
const linkKey = (id: string) => `usual-office.link.${id}`;

/** The link's address on this page's site: the server gives its path (`/#/link/<token>`). */
function onThisSite(path: string): string {
  return new URL(path, location.origin).href;
}

function keepLinkUrl(id: string, url: string) {
  try {
    localStorage.setItem(linkKey(id), url);
  } catch {
    // Not kept: copying it again makes another.
  }
}

function forgetLinkUrl(id: string) {
  try {
    localStorage.removeItem(linkKey(id));
  } catch {
    // Nothing kept.
  }
}

/** The address of the file's link, to copy: the one this browser has, or a new one. */
export async function linkUrl(id: string): Promise<Answer<string>> {
  let kept: string | null = null;
  try {
    kept = localStorage.getItem(linkKey(id));
  } catch {
    // As if none was kept.
  }
  if (kept !== null) return { ok: true, value: kept };
  const answer = await call<{ path: string }>(`/api/files/${enc(id)}/link/token`, {});
  if (!answer.ok) return answer;
  const url = onThisSite(answer.value.path);
  keepLinkUrl(id, url);
  return { ok: true, value: url };
}

export type OpenedLink = {
  file: { id: string; name: string };
  role: ShareRole;
  author: { id: string; name: string };
};

/** Opens a link under a name: this browser is then a guest of its file. */
export const openLink = (token: string, name: string) =>
  call<OpenedLink>('/api/links/open', { token, name });

/**
 * THE SEAM for the sync client: the transport of a file's room on the server, which connects
 * at once and keeps connecting until closed. Its first message must be `hello`, on every open.
 */
export function transportFor(
  fileId: string,
  options: Pick<SocketTransportOptions, 'closed'> = {},
): Transport {
  return socketTransport(fileId, options);
}

/** A server file's workbook, as the order has it now: once, not kept in sync. */
export type Fetched = { content: string; seq: number; role: ShareRole };

/**
 * Fetches a file's workbook from its room: says hello with no copy, builds the workbook from the
 * snapshot and the changes after it, and closes. Fails with the reason the room gave.
 */
export function fetchWorkbook(fileId: string, transport = transportFor(fileId)): Promise<Fetched> {
  return new Promise((resolve, reject) => {
    let finished = false;
    let role: ShareRole = 'view';
    const done = (finish: () => void) => {
      if (finished) return;
      finished = true;
      stopMessages();
      stopStatus();
      transport.close();
      finish();
    };
    const stopMessages = transport.onMessage((message: ServerMessage) => {
      if (message.type === 'joined') role = message.role;
      else if (message.type === 'denied') done(() => reject(new Error(message.reason)));
      else if (message.type === 'update') done(() => reject(new Error('update')));
      else if (message.type === 'welcome') {
        try {
          const { snapshot } = message;
          if (snapshot === undefined) throw new Error('The server sent no copy of the file.');
          using workbook = Workbook.fromJson(snapshot.file);
          for (const { envelope } of message.changes) workbook.applyEnvelope(envelope);
          const content = workbook.toJson();
          done(() => resolve({ content, seq: message.head, role }));
        } catch (cause) {
          done(() => reject(cause instanceof Error ? cause : new Error(String(cause))));
        }
      }
    });
    const stopStatus = transport.onStatus((status) => {
      if (status === 'open') {
        transport.send({ type: 'hello', file: fileId, seq: 0, engine: engineVersion() });
      } else {
        // Closed before the file came: not tried again, as a sync client would.
        done(() => reject(new Error('offline')));
      }
    });
  });
}

/**
 * Brings a server file to this device, as a spreadsheet marked as it (the one already here,
 * refreshed, if there is one): what opening a file from the server or a link does. `role` is the
 * one the server lists, when known (the room says only edit or view).
 */
export async function keepFromServer(
  file: { id: string; name: string },
  role?: Role,
): Promise<SheetFile> {
  const fetched = await fetchWorkbook(file.id);
  return keepServerCopy(
    { id: file.id, role: role ?? fetched.role, seq: fetched.seq },
    file.name,
    fetched.content,
  );
}
