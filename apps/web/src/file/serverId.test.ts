import { describe, expect, test } from 'vitest';

import type { SheetFile } from '../storage.ts';
import type { ServerFile } from '../sync/serverFiles.ts';
import { openServerId, type ServerIdDeps } from './serverId.ts';

const shared: ServerFile = {
  id: 'srv-2',
  name: 'Budget',
  role: 'edit',
  owner: 'ann@example.com',
  createdAt: 0,
  updatedAt: 0,
};

/** This browser's files, the account's on the server (or why not), and what was kept. */
function world(serverAnswer: Awaited<ReturnType<ServerIdDeps['listServerFiles']>>) {
  const kept: { id: string; role: string | undefined }[] = [];
  const deps: ServerIdDeps = {
    listFiles: () =>
      Promise.resolve([
        { id: 'local-1', kind: 'sheet', server: { id: 'srv-1' } },
        { id: 'local-0', kind: 'sheet' },
        { id: 'upload-1', kind: 'upload' },
      ]),
    listServerFiles: () => Promise.resolve(serverAnswer),
    keepFromServer: (file, role) => {
      kept.push({ id: file.id, role });
      if (file.id === 'srv-gone') return Promise.reject(new Error('not_shared'));
      return Promise.resolve({ id: `kept-${file.id}` } as SheetFile);
    },
  };
  return { deps, kept };
}

describe("#/sheet/<id> with a server file's ID", () => {
  test('opens the file kept here as that server file, asking the server nothing', async () => {
    const { deps, kept } = world({ ok: false, error: 'offline', status: 0 });
    expect(await openServerId('srv-1', deps)).toEqual({ id: 'local-1' });
    expect(kept).toEqual([]);
  });

  test("signed in, brings the account's file from the server, with its role", async () => {
    const { deps, kept } = world({ ok: true, value: [shared] });
    expect(await openServerId('srv-2', deps)).toEqual({ id: 'kept-srv-2' });
    expect(kept).toEqual([{ id: 'srv-2', role: 'edit' }]);
  });

  test('none the account may open, signed out, offline or refused by its room: there is none', async () => {
    expect(await openServerId('srv-9', world({ ok: true, value: [shared] }).deps)).toEqual({
      missing: 'not found',
    });
    expect(
      await openServerId('srv-2', world({ ok: false, error: 'signed_out', status: 401 }).deps),
    ).toEqual({ missing: 'signed out' });
    expect(
      await openServerId('srv-2', world({ ok: false, error: 'offline', status: 0 }).deps),
    ).toEqual({ missing: 'not found' });
    const gone = { ...shared, id: 'srv-gone' };
    expect(await openServerId('srv-gone', world({ ok: true, value: [gone] }).deps)).toEqual({
      missing: 'not found',
    });
  });
});
