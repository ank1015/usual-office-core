# packages/sdk: the scripts' API

What an agent's script (the server's `run`, in QuickJS) and a page's own JavaScript (the app, in
the page's frame) work with: `api.d.ts`, decision 0027. Its owner is whoever writes the spec:
change it only as they ask, and say every change.

## The files

| File                  | What it is                                                                                                                                                                                                                                 |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `api.d.ts`            | The API: what agents are taught (`help()`), what all of this is checked against.                                                                                                                                                           |
| `guides/*.md`         | Guides: each is the help topic of its name (`help("design")`), and `guide(name)`.                                                                                                                                                          |
| `src/client.js`       | The client: the handles a script or page sees. Plain JavaScript (ES2020, no imports, no DOM, no Node), shipped as text and evaluated where scripts and pages run. It defines `globalThis.__usual`.                                         |
| `src/host.ts`         | `ScriptHost`: what the client's calls reach. Finds what a handle names, reads through the engine, makes each change its operations. Every wire method is in its `METHODS`.                                                                 |
| `src/help.ts`         | `help(topic)` and `guide(name)`: api.d.ts read into declarations and members, the operations, the functions.                                                                                                                               |
| `src/generated.ts`    | Generated: the text of `api.d.ts`, the guides and `src/client.js`. Never edit it.                                                                                                                                                          |
| `src/looks.ts`        | Formats, number formats, cell and table styles, borders, conditional formats and validation, as scripts write them and as the engine has them.                                                                                             |
| `src/pages.ts`        | Pages' HTML as text, with no DOM (the Worker has none): IDs (`data-uid`) taken out, carried over to the elements a write keeps, a write made one element's edit where it can be; the sites a page uses that are not allowed.               |
| `src/docs.ts`         | Documents as scripts change them: a paragraph's text as the edits word by word that make it, a document written as Markdown made the paragraph operations it is (IDs carried over), finding text, a paragraph's settings as it shows them. |
| `src/markdown.ts`     | Markdown read into a document's paragraphs, and a document's paragraphs written as Markdown (spec/agents/docs.md, AGENTS-DOCS-003). No library.                                                                                            |
| `src/address.ts`      | Addresses as people write them, and the engine's ranges.                                                                                                                                                                                   |
| `src/ops.ts`          | `workbook.ops`' operations checked against the engine's schema (`@cfworker/json-schema`), and one operation's schema for `help("op:…")`.                                                                                                   |
| `src/blocks.ts`       | A sheet's blocks of data, for `describe()`.                                                                                                                                                                                                |
| `src/fit.ts`          | `autofitColumns`: the app's rules (`apps/web/src/sheet/gridFit.ts`) with the text's width estimated from its characters, as there is no canvas in the Worker.                                                                              |
| `scripts/generate.ts` | Writes `src/generated.ts`.                                                                                                                                                                                                                 |
| `examples/*.ts`       | Scripts and page code as they are written, type-checked against `api.d.ts` alone (`tsconfig.api.json`, a step of `pnpm check`: the API's globals clash with the DOM's).                                                                    |

## How text gets into the bundle

The Worker (wrangler's esbuild) and the app (Vite) load text differently, so neither loader is
used: `scripts/generate.ts` writes the text of `api.d.ts`, `guides/*.md` and `src/client.js`
into `src/generated.ts`, as template literals. **After changing any of them, run
`node packages/sdk/scripts/generate.ts`** (or `pnpm --filter @usual-office/sdk generate`); a
test (`test/help.test.ts`) fails when the file is not what the script writes.

## The contract

`@usual-office/sdk` exports `API` (api.d.ts's text), `help(topic?)`, `guide(name)`,
`clientSource`, `ScriptHost` (with `WorkbookMeta`, `HostOptions`), and `checkOperation`,
`OPERATION_TYPES`, `operationSchema`.

- **The client**, evaluated, defines `globalThis.__usual`:
  - `scriptGlobals(call)` → `{ workbooks, help }`. `call(method, args)` gives each result at
    once (or throws), except `workbooks.list/open/create/duplicate` and `page.preview`, which
    the server answers (not the host) with promises: of `WorkbookInfo[]`, of a `WorkbookMeta`
    that the client makes a `Workbook` (the server attaches the workbook to the host first), or
    of `{url, expires}`.
  - `pageWorkbook(call, workbookId)` → the page's `workbook`; `call` gives promises. Its
    `onChange` listeners are the client's own: the transport calls `workbook.__changed()` after
    each change to the workbook, by anyone, to run them.
- **Arguments and results are JSON.** The first argument is the handle's reference (`ref`),
  which only names what it is: `{ wb }`, `{ wb, tab }`, a range's `{ wb, sheet?, address }` or
  `{ wb, sheet, used: true }` or `{ wb, sheet, table, part: 'range' | 'data' | 'column', header? }`,
  with `steps` (`['cell', r, c]`, `['row', o]`, `['column', o]`, `['offset', r, c]`,
  `['resize', r, c]`) from narrowing, which the client adds with no call; `{ wb, sheet, table }`,
  `{ wb, sheet, chart }`, `{ wb, name }`, `{ wb, sheet, rule }`, `{ wb, tab, thread }`,
  `{ wb, tab, paragraph }`, a text range's `{ wb, tab, paragraph, from, to, text }` (its text
  as found, checked before a change). A sheet
  or table is named by ID in a script (checked when the handle is made, so `wb.sheet('Nope')`
  throws there), by the name given in a page (where nothing is checked until it is read).
  Arguments left out at the end are not sent.
- **Modes.** In a script, each call's operations are applied at once to the host's copy, one
  envelope each (all or none), and kept: `ops(id)` gives them in order, and the server sends
  them as one change. A refused one throws the engine's reason and is not kept. `errorsAdded(id)`
  gives the formulas showing an error that did not when the workbook was attached. In a page,
  only the page methods below are answered, and each call's operations go to `submit` as one
  change.
- **Errors** are plain `Error`s whose message says what to do; the engine's refusals start
  `Refused:` and end with its code.

## The wire methods

Named `<handle>.<member>` as api.d.ts names them; each takes the handle's `ref` first, then the
member's arguments. ★: a page may call it too.

| Handle              | Methods                                                                                                                                                                                                                                                                                                                                                    |
| ------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| —                   | `help` (topic)                                                                                                                                                                                                                                                                                                                                             |
| `workbook`          | `name`★ `tabs` `sheets`★ `pages` `docs` `tab` `sheet` `page` `doc`★ (in a page, no call) `addSheet` `addPage` `addDoc` `range` (checks the address) `describe` `names` `addName` `allowedSites` `allowSite` `removeSite` `ops`                                                                                                                             |
| `tab`               | `info` (`{id, name, kind, index, hidden, color}`, for printing) `id` `name`★ `kind` `index` `hidden` `color` `rename` `duplicate` `delete` `move` `hide` `show` `setColor` `copyTo` (other workbook's ID, options) `comments`                                                                                                                              |
| `sheet`             | `range` (checks the address) `describe` `find` `insertRows` `deleteRows` `insertColumns` `deleteColumns` `hideRows` `showRows` `hideColumns` `showColumns` `freeze` `frozen` `tables`★ `table` `addTable` `charts` `addChart` `conditionalFormats` `addComment`                                                                                            |
| `page`              | `html` `setHtml` `editHtml` `preview`                                                                                                                                                                                                                                                                                                                      |
| `range`             | `address`★ `sheet` `rowCount`★ `columnCount`★ `values`★ `formulas`★ `text`★ `formats` `setValues`★ `clear`★ (a page's clears contents) `setFormat` `setNumberFormat` `setStyle` `setBorders` `merge` `unmerge` `setColumnWidth` `setRowHeight` `autofitColumns` `addConditionalFormat` `setValidation` `setCheckboxes` `setNote` `setLink` `sort` `copyTo` |
| `table`             | `info` `id` `name`★ `headers`★ `rows`★ `column` (checks the header) `addRows`★ `addColumn` `rename` `setStyle` `resize` `delete`                                                                                                                                                                                                                           |
| `chart`             | `info` `type` `title` `at` `update` `delete`                                                                                                                                                                                                                                                                                                               |
| `namedRange`        | `refersTo` `range` `delete`                                                                                                                                                                                                                                                                                                                                |
| `conditionalFormat` | `range` `type` `delete`                                                                                                                                                                                                                                                                                                                                    |
| `thread`            | `at` `resolved` `messages` `reply` `resolve`                                                                                                                                                                                                                                                                                                               |
| `doc`               | `paragraphs`★ (each `{id, index, text, style, list, label, runs, markdown}`) `paragraph` `text`★ `markdown`★ `setMarkdown` `insertMarkdown` `appendParagraph` `find` `replace` `styles` `describe`                                                                                                                                                         |
| `paragraph`         | `info` `index` `text` `style` `list` `label` `runs` `markdown` `align` `indentLeft` `indentRight` `indentFirst` `spaceBefore` `spaceAfter` `lineSpacing` `setText` `insertText` `appendText` `setStyle` `setFormat` `formatText` `insertParagraphAfter` `delete` `range`                                                                                   |
| `textRange`         | `text` `setFormat` `replace` `delete`                                                                                                                                                                                                                                                                                                                      |

The server answers `workbooks.list`, `workbooks.open`, `workbooks.create`,
`workbooks.duplicate` and `page.preview` itself.

## Rules

- **The client is plain JavaScript that runs anywhere**: QuickJS and a browser's frame. No
  imports, nothing newer than ES2020, no DOM, no Node, nothing from outside its function. A
  handle holds only what names it; every read is a call, so it is never stale.
- **A member a handle does not have throws, saying what it has** (the client's Proxy), and
  never for what code asks of any object (`then`, `toJSON`, symbols, `constructor`): an await
  of a handle is the handle, and printing one gives its `toJSON`.
- **Every change is the engine's operations**, applied by the engine (root AGENTS.md); the host
  never changes a workbook any other way.
- **The host is the engine's, not the browser's or the Worker's**: no DOM (`DOMParser`), no
  Node, nothing either lacks.

## Tests

`test/`, in vitest, through the real client: `test/harness.ts` evaluates `clientSource` (as
QuickJS will), wires its `call` to a `ScriptHost` on a real workbook, and runs scripts and page
code written as text, as agents write them. `test/help.test.ts` checks that every member of
api.d.ts's handles is used in a test, and that `src/generated.ts` is up to date.

    pnpm vitest run packages/sdk
