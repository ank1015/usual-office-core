# Sheets engine performance (branch sheets/perf-engine)

This file did not exist when the review started: the Codex Astra stopped (usage limit) before
writing its table, and its own paired measurements never ran. Everything below was measured by
the reviewer (Opus), on this machine, back to back.

## How it was measured

- Workloads: `python3 crates/sheets/examples/sheets_perf/fixture.py large|small OUT.json`
  (large: 5 sheets, 100,000 x 20 on sheet 1, a 10,000-cell dependency chain, 500 SUM/AVERAGE/
  VLOOKUP/XLOOKUP/IF formulas, formats, 50 data-bar rules, 3 tables with filters, 2 merges,
  200 notes, 2 charts, a pivot). Real file: the large workbook as LibreOffice re-saved it
  (`fall.xlsx`, 652 KB), local only.
- Native: `cargo run --release -p usual-sheets --example sheets_perf -- large.json large
  edit|bulk|io|memory [real.xlsx]`. Wasm: `node crates/sheets/examples/sheets_perf/wasm.mjs
  WASM_DIR large.json large edit|bulk|io|startup [real.xlsx]` on `scripts/build-wasm.sh` output.
- Before = main 192d371 (sources from `git archive`, same Cargo.lock, same flags). After = this
  branch at e91bde5. Builds alternate run by run; each cell is the median over runs of each
  run's median (p95 likewise). Edits: 1,000 samples per run, 3 runs; viewport 31 samples; bulk
  ops 3 per run (fresh workbook each), 2 runs; io 3 per run, 3 runs. Machine shared and loaded.
- Equality: the wasm builds' outputs on the small and large workloads (to_json, xlsx bytes,
  after sort, after paste, after a 10,000-cell fill, and the fill's reverse) hash identically to
  main's (`verify.mjs`).

## Before -> after (main -> this branch)

| Target | main | branch | change |
|---|---|---|---|
| Release wasm raw | 8,584,954 B | 8,598,086 B | +13,132 (+0.15%) |
| Release wasm gzip -9 | 2,230,771 B | 2,234,025 B | +3,254 (+0.15%) |
| Release wasm brotli | 1,460,776 B | 1,462,295 B | +1,519 (+0.10%) |
| setCell value, wasm p50 / p95 | 8 / 14 us | 6 / 10 us | -25% |
| setCell formula with a dependent, wasm p50 / p95 | 9 / 10 us | 7 / 8 us | -22% |
| setCell value, native p50 / p95 | 2 / 2 us | 1 / 1 us | -50% |
| setCell formula with a dependent, native p50 / p95 | 3 / 3 us | 2 / 2 us | -33% |
| Recalc 10,000-cell chain, wasm | 12.2 ms | 10.7 ms | -12% |
| Recalc 10,000-cell chain, native | 8.6 ms | 6.9 ms | -19% |
| Fill 10,000 rows, wasm | 57.0 ms | 33.7 ms | -41% |
| Fill 10,000 rows, native | 17.4 ms | 7.4 ms | -57% |
| Sort 100,000 x 20, wasm | 606 ms | 323 ms | -47% |
| Sort 100,000 x 20, native | 430 ms | 198 ms | -54% |
| Paste 1,000 x 20, wasm | 160 ms | 109 ms | -32% |
| Paste 1,000 x 20, native | 110 ms | 68 ms | -38% |
| Viewport A50000:T50049, wasm p50 / p95 | 12.9 / 13.8 ms | 1.38 / 1.92 ms | -89% |
| Viewport A50000:T50049, native p50 / p95 | 16.3 / 17.8 ms | 0.48 / 0.50 ms | -97% |
| to_json, wasm | 298 ms | 294 ms | -1% |
| to_json, native | 161 ms | 160 ms | 0% |
| from_json, wasm | 931 ms | 554 ms | -41% |
| from_json, native | 438 ms | 200 ms | -54% |
| xlsx write, wasm | 1,672 ms | 947 ms | -43% |
| xlsx write, native | 1,199 ms | 623 ms | -48% |
| xlsx read (+ to_json in wasm), wasm | 3,095 ms | 2,884 ms | -7% |
| xlsx read, native | 3,297 ms | 1,831 ms | -44% |
| real xlsx read (+ to_json), wasm | 2,597 ms | 2,513 ms | -3% |
| real xlsx read, native | 3,017 ms | 2,707 ms | -10% |
| real xlsx write, wasm | 426 ms | 389 ms | -9% |
| real xlsx write, native | 306 ms | 267 ms | -13% |
| Engine memory, wasm linear memory after load | 274.1 MB | 219.9 MB | -20% |
| Engine memory, native max RSS (load) | 373 MB | 341 MB | -9% |
| Wasm instantiate in Chromium (compiled module) | 0.3 ms | 0.3 ms | same |

Wasm edit and bulk "main" numbers come from the run paired with an intermediate build (all of the
branch but the last writer commit); io, startup and every native number from runs paired with the
final build.

## Where each gain comes from (paired, native release unless noted)

| Change | Commit | Metric | before -> after |
|---|---|---|---|
| Astra's commits together (bounded reads skip the whole-sheet scan; narrow ranges indexed per column; snapshot decoded once; smaller XML trees; style fast path) | 6665f33, af4ac6f, f8774f9 | viewport / chain / formula edit / fill / paste / max RSS | 16.6 -> 0.49 ms / 9.0 -> 7.1 ms / 3 -> 2 us / 18.4 -> 13.8 ms / 112 -> 98 ms / 373 -> 341 MB |
| Sort moves strings instead of cloning, ranged removal, merged undo areas | bd623a4 (WIP, kept) | sort / fill / paste | 454 -> 217 ms / 13.8 -> 8.5 ms / 98 -> 79 ms |
| CRC-32 slicing-by-8, XML escape in runs | 4117e42 | xlsx write / read | 957 -> 775 ms / 1978 -> 1768 ms |
| File inputs loaded at once | a7cea7e | from_json | 311 -> 193 ms |
| Writer walks inputs beside cells | e91bde5 | xlsx write | 773 -> 623 ms |

## Wasm size: what is there, and what the profile can do

From the name section of the release module (`wasmsize.mjs`-style walk of the code section):
8.89 MB of function bodies. Serde is most of it: deserialization code 3.8 MB (43%), of which
`serde::__private::de::content` alone is 2.5 MB in 7,754 functions, serialization 1.8 MB.
Content buffering comes from internally tagged enums (`#[serde(tag = "type")]` on `Op`, chart,
page-layout and style types here, and the docs engine's), instantiated once per error type
(serde_json and serde_wasm_bindgen) for every type reachable from them. Formatting (`core::fmt`)
is 86 KB, panic machinery 2 KB, the 282 functions' module 332 KB: not where the bytes are.
Shrinking the Content code means hand-written deserializers for the tagged enums with the same
error texts, or one deserializer path at the boundary (crates/wasm): neither is behaviour-safe
inside this pass, so it is left as the next step.

Profile and flag experiments (same sources; raw / gzip / brotli; latency vs the shipped flags,
wasm, paired):

| Variant | raw | gzip | brotli | latency |
|---|---|---|---|---|
| shipped: opt-level s, inline-threshold 15 | 8,597,425 | 2,233,694 | 1,462,300 | - |
| inline-threshold 5 | 8,619,429 | 2,227,136 | 1,463,823 | not measured |
| inline-threshold 0 | 8,722,351 | 2,246,847 | 1,477,255 | not measured |
| + `-inlinehint-threshold=100` | 8,318,133 (-3.2%) | 2,137,845 (-4.3%) | 1,414,952 (-3.2%) | edits/chain same; sort +4%, xlsx write +21%, xlsx read +21% |
| + `-inlinehint-threshold=50` | 8,095,638 (-5.8%) | 2,082,842 (-6.8%) | 1,388,691 (-5.0%) | sort +10%, xlsx write +31%, xlsx read +57% |
| + `-inlinehint-threshold=15` | 7,947,956 (-7.6%) | 2,016,485 (-9.7%) | 1,355,031 (-7.3%) | chain +23%, sort +15%, xlsx write +55%, xlsx read +82% |
| opt-level z (threshold 15) | 7,823,025 (-9.0%) | 1,966,663 (-12%) | 1,331,052 (-9.0%) | edits +20-30%, chain +24%, sort +24%, xlsx write +35%, xlsx read +77% |
| opt-level z, threshold 5 | 7,821,064 | 1,939,171 | 1,314,954 (-10%) | as z |
| z for dependencies only | 8,590,665 | 2,233,394 | 1,464,186 | - |
| z for dependencies and usual-wasm | 8,445,405 | 2,232,957 | 1,470,238 | - |
| `-enable-merge-functions` | identical | | | - |

At opt-level "s", functions marked `#[inline]` (most of std's and Serde's small helpers) are
inlined up to LLVM's hint threshold (325) despite `-inline-threshold=15`; that is where the
hint flag's bytes come from, and also why it slows the XML and zip loops. None of these was
adopted: each makes some target slower than main (xlsx read) or much slower than this branch.
If size matters more than xlsx throughput, `-C llvm-args=-inlinehint-threshold=100` in
`scripts/build-wasm.sh` is the cheapest trade (-47 KB brotli, interactive paths unchanged).

## Review notes

- `RangeIndex` now files ranges up to 4 columns wide under each column. Correct because a
  formula's dependencies are always unindexed as a whole set before re-indexing (no partial
  removal can drop a column another of its ranges still needs), and `affected()` dedupes.
- `from_json`'s single decode keeps the old error precedence (header first) for anything but a
  well-formed current file.
- The style fast path compared `0.0 == -0.0` font sizes as equal while their catalogue keys
  differ; such styles now take the key path (a7cea7e).
- WIP commit bd623a4 was sound: formula translation still happens (and can fail) before any
  mutation, `extract_if` over the row-major interval plus the column check removes exactly the
  cells `retain` removed, undo areas are merged only when their union is a rectangle (all their
  consumers are "any of" tests), and `cells_diff` relies on `partial()` having clipped `was` to
  the very same areas. All tests (including `verify-reverse`) pass and the sort/paste/fill
  outputs and reverses hash the same as main's. Kept, not reverted.

## Checks (at e91bde5)

`scripts/build-wasm.sh` (release, sizes above) and `--dev`; `pnpm --silent tsc -p .` ok;
`pnpm --silent oxlint --deny-warnings` ok; `pnpm --silent vitest run` 871 passed, 1 skipped;
`cargo test -q --workspace` all ok (626 passed, 1 ignored); `cargo fmt --check` ok;
`cargo clippy --all-targets -- -D warnings` ok; `CI=1 PREVIEW_PORT=4464 pnpm playwright test
--reporter=line` 844 passed, 8 skipped (web app built with the release wasm: the dev wasm,
66 MB, is over the PWA precache limit and `vite build` refuses it).
