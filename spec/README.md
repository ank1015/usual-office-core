# Document specifications

The requirements in `docs/` describe the local document app, engine and Word interchange. The requirement IDs also appear in the acceptance tests. The screenshots in `reference/word/` are the reference for how the editor looks and behaves.

`acceptance/*.test.ts` exercises the engine through the Node wasm loader. `acceptance/*.spec.ts` opens the built app in Chromium. The app's browser tests also cover local file management and offline reopening. Run `pnpm check:full` for both layers.

Change the requirements and their acceptance criteria together before implementing a feature. Keep surviving requirement IDs stable.
