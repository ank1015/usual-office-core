# Usual Office Core

The open core of Usual Office is an office suite as parts: documents, spreadsheets, presentations and canvases of HTML pages. Engines written in Rust keep the content, and React editors show and edit it. A workbook holds tabs of any of these kinds, and it can link data between them. Word, Excel and PowerPoint files go in and come out.

Use it at the level you need:

| Package                 | What it is                                                                                                                                                                     |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `@usual-office/core`    | The engines, compiled to WebAssembly, with Office file conversion. It runs headless in browsers, Node, Deno, Bun and Workers.                                                  |
| `@usual-office/session` | An open workbook over any backend. It commits its changes in order, follows others' changes, and handles undo, presence and links. IndexedDB and memory backends are included. |
| `@usual-office/editor`  | The editors as React components: `WorkbookEditor` for a whole workbook, one editor per kind, read-only views, extensions and a keymap.                                         |
| `@usual-office/embed`   | The editor on any page from one script tag: `UsualOffice.mount`, the `<usual-office-workbook>` element, or an iframe on another origin.                                        |

A program that edits an `.xlsx` with no page at all:

```ts
import { load } from '@usual-office/core';
import { fromXlsx, toXlsx } from '@usual-office/core/io';

await load({ engines: ['book', 'sheets', 'io'] });
using wb = fromXlsx(bytes, { name: 'Q3' });
const sheet = wb.book.value.tabs[0]?.part ?? '';
wb.apply(
  wb.change({ author }).sheets([{ type: 'setCell', sheet, row: 0, col: 3, input: '=SUM(A:A)' }]),
);
const { bytes: out } = toXlsx(wb);
```

The editor in a React app, over the device's storage:

```tsx
const backend = indexedDbBackend({ name: 'my-app' });
const session = await openWorkbook({ backend, id, author, lazy: true });
<WorkbookEditor session={session} services={{ fonts: googleFonts() }} />;
```

- [The API reference](docs/api.md) maps what each package exports.
- [The examples](examples/README.md) are working programs for each way in.
- [The contracts](contracts/README.md) are the formats and protocols a host depends on: operations, files, the backend, presence, extensions and the embed.

`apps/web` is the reference app, built from these packages. It lists the workbooks kept on the device and opens one in the editor, and it works offline after the first visit.

## Google Fonts and privacy

The editor downloads no fonts unless its host passes a font provider. The reference app passes `googleFonts()`. Its font picker includes an offline catalogue of Google Fonts. When you apply a Google font, or open a file that uses one, the app downloads the family if the browser lacks it. Google receives the family and style requested and the connection's IP address, but no document text or title. Downloaded fonts are saved in this browser for offline use. To turn off new downloads, clear **Download Google Fonts when used** under **File › Options**. A host can serve its own font files instead with `fontFiles()`.

## Run locally

Use the Node version in `.nvmrc`, pnpm from `package.json`, Rust from `rust-toolchain.toml`, and the wasm-bindgen CLI version in `Cargo.lock`. On a new machine, `scripts/setup.sh` installs the tools and the browsers the tests use (Chromium, Firefox and WebKit).

```sh
pnpm install
pnpm dev
```

Open http://localhost:5173. The dev command builds the engines for the browser. To serve the production app locally, run `pnpm build` and `pnpm preview`.

## Checks

`pnpm check` runs formatting, lint, boundary checks, Rust and TypeScript tests, builds wasm, checks types and runs the examples. `pnpm check:full` also builds the production app and the packages as published. It tests the app in Chromium, and the embed in Firefox and WebKit too. Set `PREVIEW_PORT` to choose the browser test port.

Read [the architecture](docs/architecture.md) for the path of an edit from the browser to storage, [the vision](docs/vision.md) for the layers and why, [the specifications](spec/README.md) for behavior, [the decisions](docs/decisions/README.md) for what was chosen, and [AGENTS.md](AGENTS.md) for contributor instructions.

Licensed under the [GNU Affero General Public License, version 3](LICENSE) (`AGPL-3.0-only`). Test fixtures under `spec/acceptance/fixtures/` that carry their own LICENSE keep it.
