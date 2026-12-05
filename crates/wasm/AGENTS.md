# crates/wasm: the engine for the browser

`crates/core` behind wasm-bindgen, and nothing else: each function turns JavaScript values into
the core's, calls it, and turns the answer back. **No logic here**: anything that decides
something belongs in `crates/core`, where it is tested natively.

- Values cross as plain objects, by `serde-wasm-bindgen`, with their TypeScript types from the
  core's (tsify). Parameters and returns are typed with `unchecked_param_type` and
  `unchecked_return_type`, naming the core's types.
- A core error crosses as a JavaScript error whose message starts with its code in brackets,
  such as `[unknown_sheet] …`; `packages/core` reads the code back.
- It is built by `scripts/build-wasm.sh` into `packages/core/wasm/` (not committed). The
  wasm-bindgen command must be the crate's version exactly: the script says how to install it.

**Expose a core function**: a `#[wasm_bindgen]` function or method here, named in camelCase
for JavaScript (`js_name`), then a wrapper in `packages/core/src/index.ts`, with a test in
`packages/core/test/`.
