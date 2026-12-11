# apps/web

The app around `@usual-office/editor`: the page's address (`src/route.ts`, `#/doc/<book>/…`), the
file list (`Workspace` from `@usual-office/editor/workspace`), a `WorkbookEditor` for the open
workbook (`src/App.tsx`), and offline support (the service worker in `vite.config.ts`).
`src/start.tsx` starts the app over its backend: `indexedDbBackend` from `@usual-office/session`,
which alone touches IndexedDB. Keep editor behaviour in `packages/editor`; the app only routes
and offers services (`googleFonts()`). Browser tests in `e2e/` and the harness pages in
`harness/` run against a production build (`npx vite build` first).
