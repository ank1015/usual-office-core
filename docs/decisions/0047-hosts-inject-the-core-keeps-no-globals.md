# Hosts inject; the core keeps no globals

Decision 0046 gave the editor one session to edit, but the page still held some of its state.
Each IndexedDB backend shared one page-global database (`useDatabase`). The editor wrote
preferences to `localStorage` in eighteen places: zoom, view options, recent items, AutoCorrect,
the dictionary, canvas sidebars, export settings, and what canvas Copy holds. It took the
author's name from `localStorage` (`currentAuthor`). It made `linkTo`'s default from
`location.href`. A present window pushed screens onto the page's `history`. Some per-editor state
sat in module variables, so two editors on a page shared it. This decision moves all of it
behind what the host gives.

- **Each backend keeps its own database.** `indexedDbBackend({ name, indexedDB? })` holds its
  connection, upgrade state and channels. Two backends with different names work side by side on
  one page. The page-global functions are gone: `useDatabase`, `databaseName`, `connection`,
  `resetDbForTests`, and the free `isUpgradeBlocked` and `subscribeToUpgrade`. The backend now
  carries `upgradeBlocked`, `onUpgradeBlocked` and `close()`. `keptValues` is gone too, because
  nothing used it.

- **The host gives the person's preferences.** `EditorServices.preferences` is a
  `Preferences` store (`get(key)`, `set(key, value)`), synchronous because the editor reads it as
  it draws.
  - `localPreferences({ prefix?, storage? })` keeps it in `localStorage`. It is the only file of
    the editor that touches storage, and it lives in `src/services`.
  - `memoryPreferences()` keeps it while the object lives. It is the default: without a store,
    each editor keeps its own.
  - The editor reads every preference through the store: settings, recent lists, zoom, the
    personal dictionary, import notes, what canvas Copy holds, and Paste Properties.
  - A store shared by several editors shares those values, which is how Copy in one editor
    pastes in another.
  - The app gives `localPreferences()`. The embed gives one store for the page: in memory with
    `memory` storage, else `localPreferences()`.
  - `FontProvider.offer` takes the editor's preferences, which keep whether Google Fonts may
    download.
  - An import outside any editor (the Workspace, `importFile`) keeps the note of what it left
    out in the preferences it is given (`Workspace`'s `preferences`, `importFile`'s
    `{ preferences }`). The editor that opens the tab reads the note from the same store.

- **The author is the session's.** `Session.author` can be renamed: `setAuthorName(name)` keeps
  the ID, names later changes and presence anew, and emits `author`. File › Options calls it.
  Comments, notes and tracked changes read the session's name. The editor no longer exports
  `currentAuthor`. A host that wants the name kept keeps it itself: the app stores it in its own
  `localStorage` entry when `author` fires, and opens later workbooks under it. A canvas tab's
  changes now carry the workbook's author, not a separate `local` one.

- **The editor reads neither the page's address nor its history.**
  - `linkTo`'s default is the workbook link itself (`#/book/<id>/<tab>…`, `hrefOf`), which the
    editor can follow. A host that wants full URLs gives `linkTo`.
  - Following a link reads it against an address no page has.
  - "Back to the workspace" is a button that calls `navigate`, which reaches the host's
    `onClose`.
  - The present window's player takes a `PlayerHistory` (`push`, `replace`, `back`, `forward`,
    `listen`) instead of `windowed`. The canvas harness gives one over the browser's history.
  - `parseRoute` and `hrefOf` stay in the editor because they are the format of links inside
    documents. The app reuses that format for its own address, and that choice is the app's.

- **Per-editor state is per editor.** The module-state audit found some state shared by every
  editor on the page, and moved it into the instance (`instanceOf`) or a component. This fixed:
  - Format Painter, Paste Options and the paste-values key in sheets;
  - the table pen and Align to Slide in slides;
  - the browser's named highlights for spelling and Find in docs, which each editor now adds to
    rather than replaces.

  What stays shared is commented where it is defined: caches keyed by content or by one editor's
  own objects, loaded modules, the slides clipboard (one per page, decision 0043), and what the
  page has one of (`document.fonts`, the file picker, printing).

- **The boundary is checked.** `boundaries.json` forbids the editor's source to name
  `localStorage`, `sessionStorage`, `window.location`, `location.href` and its kin, `pushState`,
  `replaceState`, `popstate` and `hashchange`. Three places are exempt:
  - the harness folders, which own their test pages;
  - `src/services`, which holds stores a host may choose to give.

What it costs:

- **Preferences set in one tab reach another only on reload.** `localPreferences` reads each key
  once per store, and nothing listens for `storage` events.
- **Without a store, nothing outlives the editor.** An editor given no preferences forgets them
  when it closes, and its Copy pastes only within it. The embed's `memory` storage shares one
  store for the page.
- **The author's name is not the editor's to keep.** A host that does not listen for `author`
  opens the next workbook under the name it chose.
- **Old keys are not migrated.** Preferences kept by earlier builds under their old
  `localStorage` keys are not read. There are no users to lose them.
