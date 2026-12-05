# 0005: Offline first

**Decided.** The app is a static site that works with no network once it has been opened: a
service worker (vite-plugin-pwa) keeps every file of the build, the engine's wasm included.
Files are in IndexedDB. Pages are addressed in the URL's hash (`#/sheet/<id>`), so that every
address is the same `index.html`, offline too.

**Why.** The suite is meant to work entirely in the browser; the cloud, when it comes, is a copy,
not where files are.

**Not chosen.** The Origin Private File System for files: faster for large binary files, which
we do not have yet. It may come with imported files.

**What it means.** Nothing may need the network to open or edit a file. A browser test
(`apps/web/e2e/offline.spec.ts`) checks it. A new version reaches someone who has the app open
when the service worker updates, not at once.
