#!/bin/sh
# The app with the opt-in boundary profiler (packages/core/src/boundaryPerf.ts) and the release
# engine, for spec/acceptance/sheets-boundary-perf.spec.ts. Ordinary builds compile it out.
set -eu
cd "$(dirname "$0")/../../.."
export CARGO_INCREMENTAL=0
export CARGO_TARGET_WASM32_UNKNOWN_UNKNOWN_RUSTFLAGS="${CARGO_TARGET_WASM32_UNKNOWN_UNKNOWN_RUSTFLAGS:-} -C llvm-args=-inline-threshold=15"
cargo build --quiet --offline -p usual-wasm --target wasm32-unknown-unknown --release --features boundary-perf
rm -rf packages/core/wasm
wasm-bindgen target/wasm32-unknown-unknown/release/usual_wasm.wasm --out-dir packages/core/wasm \
  --target web --typescript --remove-name-section
VITE_BOUNDARY_PERF=1 pnpm --filter @usual-office/web build
