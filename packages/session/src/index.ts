// `@usual-office/session`: an open workbook. `openWorkbook` gives a `Session` over a backend's
// log; the backends are entries of their own (`/memory`, `/indexeddb`), and so is the offline
// cache over a remote one (`/cache`). The interfaces a host implements are re-exported here.

export * from './session.ts';
export { memoryKeep, type KeptChange, type KeptChanges } from './kept.ts';
export type { MoveOwn, Moved } from './copy.ts';
export type {
  Backend,
  BackendAssets,
  CachingBackend,
  CommitNote,
  CommitResult,
  RemoteBackend,
  Upstream,
  WorkbookLog,
  WorkbookSummary,
} from '@usual-office/core/backend';
