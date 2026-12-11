# Examples

Each example is a small program that uses the core as another project would, through
`@usual-office/core`, `@usual-office/session`, `@usual-office/editor`, `@usual-office/embed`
and the Rust crates. [The API reference](../docs/api.md) maps what each package exports.
`pnpm check` builds and runs every one (`main.ts`), so they stay working; a page's example is
built and tested in the browser.

| Example                              | What it shows                                                                                                                                                                                                                                                                                                            |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| [node-convert](node-convert)         | Office files to one `.uoffice` workbook and back in Node, with `load()` and `core/io`, and no app.                                                                                                                                                                                                                       |
| [custom-engine](custom-engine)       | An engine the core does not know (a tab of counters), built into its own wasm bundle with the document engine, and driven from Node.                                                                                                                                                                                     |
| [custom-extension](custom-extension) | An extension (`crm.tsx`) that adds a group to the Insert tab, a context menu item and a side panel, and types into the document. Its page is `apps/web/harness/custom-extension.html`, tested by `apps/web/e2e/custom-extension.spec.ts`.                                                                                |
| [react-app](react-app)               | The editor in a React app built with Vite: `configure`, `importFile` and `WorkbookEditor` with its own bar, opening a file and downloading a `.docx`. `scripts/check-packed.sh` type-checks and builds it from the packed packages, as a project outside the repository would.                                           |
| [embed-script](embed-script)         | The editor on a plain HTML page with one script tag, under a strict Content Security Policy: `UsualOffice.mount` (`index.html`), `<usual-office-workbook>` (`element.html`) and `UsualOffice.frame` across origins (`frame.html`). `node scripts/serve-embed.ts` serves it; `packages/embed/e2e/embed.spec.ts` tests it. |
| Example                              | What it shows                                                                                                                                                                                                                                                                                                            |
| ------------------------------------ | -----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------                                                                                |
| [custom-backend](custom-backend)     | A host that keeps workbooks on its own server: a log over HTTP (`server.ts`), a backend that calls it with `fetch` and follows by long polling (`client.ts`), checked by `testBackend`, and two sessions editing one workbook through it.                                                                                |

Run one with `node examples/<name>/main.ts` after `scripts/build-wasm.sh --dev` (and the
example's own `build.sh`, if it has one).
