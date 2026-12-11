// A page's backend served across a MessagePort (`frame` with `storage: { remote }`) is a backend
// as the contract has it: the conformance suite passes through the port, the optional members
// are the page's, errors cross, and a disposed log answers nothing more.
import type { RemoteBackend } from '@usual-office/core/backend';
import { testBackend } from '@usual-office/core/testing';
import { memoryBackend } from '@usual-office/session/memory';
import { afterEach, expect, test } from 'vitest';

import { backendHas, backendOverPort, serveBackend } from '../src/remotePort.ts';

const stops: (() => void)[] = [];
afterEach(() => {
  for (const stop of stops.splice(0)) stop();
});

/** `remote` served on one end of a channel, and the backend at the other. */
function across(remote: RemoteBackend = memoryBackend()) {
  const { port1, port2 } = new MessageChannel();
  stops.push(serveBackend(remote, port1), () => port2.close());
  return backendOverPort(port2, backendHas(remote));
}

/** A memory backend with only the members every backend has, and `list` as given. */
function bare(list?: RemoteBackend['list']): RemoteBackend {
  const memory = memoryBackend();
  return {
    list: list ?? (() => memory.list()),
    create: (book, contents) => memory.create(book, contents),
    delete: (id) => memory.delete(id),
    open: (id) => memory.open(id),
  };
}

test('a backend across a port conforms to the backend contract', async () => {
  expect(await testBackend(() => across())).toEqual([]);
  expect(await testBackend(() => across(bare()))).toEqual([]);
});

test("the page's backend's optional members are the frame's, and its errors cross", async () => {
  const backend = across();
  expect(typeof backend.watch).toBe('function');
  expect(typeof backend.opened).toBe('function');
  const without = across(bare());
  expect(without.watch).toBeUndefined();
  expect(without.opened).toBeUndefined();

  const failing = across(
    bare(() => Promise.reject(Object.assign(new Error('No access'), { name: 'Forbidden' }))),
  );
  await expect(failing.list()).rejects.toMatchObject({ name: 'Forbidden', message: 'No access' });

  const log = backend.open('nothing');
  await expect(log.snapshot()).resolves.toBeUndefined();
  await log[Symbol.asyncDispose]();
  await expect(log.snapshot()).rejects.toThrow('That workbook was closed.');
});
