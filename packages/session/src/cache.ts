// A device's copy of workbooks kept elsewhere (CHANGE-BACKEND-003): each workbook opened is
// kept in the local backend, which follows the remote's log and commits to it, so it opens and
// edits offline. The workbooks listed, created and deleted are the device's; a workbook the
// remote lacks starts the remote's log from the device's copy when it is opened.

import type { CachingBackend, RemoteBackend, WorkbookLog } from '@usual-office/core/backend';

/** `local` keeping a copy of each of `remote`'s workbooks it opens. */
export function withLocalCache(remote: RemoteBackend, local: CachingBackend): CachingBackend {
  return {
    list: () => local.list(),
    create: (book, contents) => local.create(book, contents),
    delete: (id) => local.delete(id),
    open: (id): WorkbookLog => local.cache(id, remote.open(id)),
    cache: (id, upstream) => local.cache(id, upstream),
  };
}
