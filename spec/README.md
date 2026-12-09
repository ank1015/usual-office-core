# Document and spreadsheet specifications

The requirements in `docs/` describe the local document app, its workbooks, the engine and Word interchange. `links/` specifies data links between files (decision 0032), for every file kind. The requirement IDs also appear in the acceptance tests. The screenshots in `reference/word/` are the reference for how the editor looks and behaves.

`acceptance/*.test.ts` exercises the engine through the Node wasm loader. `acceptance/*.spec.ts` opens the built app in Chromium. The app's browser tests also cover local file management and offline reopening. Run `pnpm check:full` for both layers.

Change the requirements and their acceptance criteria together before implementing a feature. Keep surviving requirement IDs stable.

`sheets/` describes spreadsheet grids, formulas, workbook files, ribbon commands and sheet tabs. The `acceptance/sheets-*.test.ts` suites exercise the spreadsheet engine through the shared wasm module.

`html/` describes HTML tabs (decision 0036): one page of HTML, styles and scripts, stored and edited with the canvas engine and shown as a browser shows it.

`slides/` describes slides tabs (decision 0039): decks that open and save PowerPoint files, built by people and agents through one engine. `slides/catalogue.md` lists every feature with the phase that brings it, and `reference/powerpoint/` is the reference for how the editor looks.

`changes/` describes a change (decision 0037): the envelope every tab's edits travel in, the workbook's structure as operations, and what keeps every copy of a workbook the same. Its log and backend sections describe a workbook kept as its changes (decision 0038).
