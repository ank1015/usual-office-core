#!/bin/sh
set -eu
cd "$(dirname "$0")/../../.."
cargo build --offline -p usual-wasm --target wasm32-unknown-unknown --features boundary-perf
wasm-bindgen target/wasm32-unknown-unknown/debug/usual_wasm.wasm --out-dir packages/core/wasm --target web --typescript
VITE_BOUNDARY_PERF=1 pnpm --filter @usual-office/web build
