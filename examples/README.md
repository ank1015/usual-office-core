# Examples

Each example is a small program that uses the core as another project would, through
`@usual-office/core` and the Rust crates. `pnpm check` builds and runs every one (`main.ts`), so
they stay working.

| Example                        | What it shows                                                                                                                        |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------ |
| [node-convert](node-convert)   | Office files to one `.uoffice` workbook and back in Node, with `load()` and `core/io`, and no app.                                   |
| [custom-engine](custom-engine) | An engine the core does not know (a tab of counters), built into its own wasm bundle with the document engine, and driven from Node. |

Run one with `node examples/<name>/main.ts` after `scripts/build-wasm.sh --dev` (and the
example's own `build.sh`, if it has one).
