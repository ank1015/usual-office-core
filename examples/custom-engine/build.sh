#!/bin/sh
# Builds the example's wasm bundle (documents + tallies) into examples/custom-engine/pkg.
set -eu
cd "$(dirname "$0")/../.."
cargo build --quiet -p usual-example-custom-engine --target wasm32-unknown-unknown
wasm-bindgen target/wasm32-unknown-unknown/debug/usual_example_custom_engine.wasm \
  --out-dir examples/custom-engine/pkg --target web
