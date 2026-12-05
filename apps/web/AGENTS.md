# apps/web

Home lists local files. The route `#/doc/<id>` opens the standalone editor. Send every document edit through `src/editor/editor.tsx`; this records the reverse and triggers a local save. Keep visual selection and pagination in `src/doc/`. Store titles and native document snapshots through `src/storage.ts`. Use bundled assets. Run the browser tests against a production build.
