// `#/sheet/<id>` with a server file's ID, not this browser's: the links an agent's `run` gives
// (`https://usualoffice.com/#/sheet/<serverFileId>`). The file kept here as that server file
// opens; or, signed in to an account that may open it, it is brought from the server first.

import { listFiles, type SheetFile } from '../storage.ts';
import {
  type Answer,
  keepFromServer,
  listServerFiles,
  type Role,
  type ServerFile,
} from '../sync/serverFiles.ts';

/** Where a server file's ID leads: this browser's file of it, or why there is none. */
export type ServerIdOpens = { id: string } | { missing: 'signed out' | 'not found' };

export type ServerIdDeps = {
  listFiles: () => Promise<{ id: string; kind: string; server?: { id: string } }[]>;
  listServerFiles: () => Promise<Answer<ServerFile[]>>;
  keepFromServer: (file: { id: string; name: string }, role?: Role) => Promise<SheetFile>;
};

const DEPS: ServerIdDeps = { listFiles, listServerFiles, keepFromServer };

/** The file of this browser that a server file's ID names, kept here from the server if need be. */
export async function openServerId(id: string, deps = DEPS): Promise<ServerIdOpens> {
  const here = (await deps.listFiles()).find((f) => f.kind === 'sheet' && f.server?.id === id);
  if (here !== undefined) return { id: here.id };
  const listed = await deps.listServerFiles();
  if (!listed.ok) return { missing: listed.status === 401 ? 'signed out' : 'not found' };
  const file = listed.value.find((f) => f.id === id);
  if (file === undefined) return { missing: 'not found' };
  try {
    return { id: (await deps.keepFromServer(file, file.role)).id };
  } catch {
    // The room refused it (no longer shared), or the network went: there is no such file here.
    return { missing: 'not found' };
  }
}
