# 0004: Files are the users' data

**Decided.** Files live in the person's browser, and before there is a cloud copy nothing else
has them. So both places they are kept are versioned, and never broken:

- **The engine's file** (`crates/core/src/file.rs`): JSON, with its format and version first.
  Every version ever written opens in every later app; each has a fixture in
  `crates/core/tests/fixtures/`, which a test opens. A newer file than the app knows is refused,
  never opened and overwritten. A file is read by applying operations, so it is checked as edits
  are.
- **The browser's storage** (`apps/web/src/storage.ts`): IndexedDB, with `DB_VERSION` and an
  upgrade from every earlier version.
- The app asks the browser to keep its storage (`navigator.storage.persist()`), which otherwise
  may be cleared when space is short.

**Why.** A bug elsewhere is fixed by the next deploy. A bug here deletes people's work, for good.

**Not chosen.** An unversioned format "until it settles": the first person to use it has a file
of that format.

**What it means.** Either changes only when a requirement needs it, with its upgrade tested
(0008).
