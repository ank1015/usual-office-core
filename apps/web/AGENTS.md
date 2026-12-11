# apps/web

Home lists local files. The route `#/doc/<id>` opens the standalone editor. Send every document edit through `src/editor/editor.tsx`; this records the reverse and triggers a local save. Keep visual selection and pagination in `src/doc/`. Open and save workbooks through `@usual-office/session`: the page starts the app over a backend (`src/start.tsx`), and only the session touches IndexedDB. Use bundled assets. Run the browser tests against a production build.
