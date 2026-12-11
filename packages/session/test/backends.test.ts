// The backends in `@usual-office/session` pass the backend conformance suite
// (`@usual-office/core/testing`), as any backend a host writes should.
import { testBackend } from '@usual-office/core/testing';
import { afterEach, describe, expect, test } from 'vitest';

import { indexedDbBackend } from '../src/indexeddb/backend.ts';
import { memoryBackend } from '../src/memory.ts';
import { installFakeIndexedDb, resetFakeIndexedDb } from './fakeIndexedDb.ts';

/** A new, empty database for each check: the page's, as the tests' setup names it. */
function freshIndexedDb() {
  installFakeIndexedDb();
  return indexedDbBackend({ name: 'usual-office-documents' });
}

test('memoryBackend() conforms to the backend contract', async () => {
  expect(await testBackend(() => memoryBackend())).toEqual([]);
});

describe('indexedDbBackend()', () => {
  afterEach(resetFakeIndexedDb);

  test('conforms to the backend contract', async () => {
    expect(await testBackend(freshIndexedDb)).toEqual([]);
  });
});
