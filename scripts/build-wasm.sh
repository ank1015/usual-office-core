#!/bin/sh
# Builds the engine for the browser: crates/wasm compiled to WebAssembly, then wasm-bindgen's
# JavaScript and TypeScript for it, into packages/core/wasm (which git ignores).
#
#   scripts/build-wasm.sh            a release build, as the app ships
#   scripts/build-wasm.sh --dev      a debug build, faster to make, for checks and tests
set -eu
cd "$(dirname "$0")/.."

profile=release
[ "${1:-}" = --dev ] && profile=dev
dir=$([ "$profile" = dev ] && echo debug || echo release)

# The wasm-bindgen command must be the version of the crate, or its output does not work.
want=$(sed -n '/^name = "wasm-bindgen"$/{n;s/^version = "\(.*\)"$/\1/p;}' Cargo.lock)
have=$(wasm-bindgen --version 2>/dev/null | cut -d' ' -f2 || true)
if [ "$have" != "$want" ]; then
  echo "wasm-bindgen ${have:-is not installed}, and the crate is $want. Install it with:" >&2
  echo "  cargo install wasm-bindgen-cli --version $want --locked" >&2
  exit 1
fi

# With fat LTO, LLVM's default inlining duplicates large Serde visitors throughout the
# linked module. Limit that growth in the shipping wasm while retaining opt-level "s".
if [ "$profile" = release ]; then
  export CARGO_TARGET_WASM32_UNKNOWN_UNKNOWN_RUSTFLAGS="${CARGO_TARGET_WASM32_UNKNOWN_UNKNOWN_RUSTFLAGS:-} -C llvm-args=-inline-threshold=15"
fi

cargo build --quiet -p usual-wasm --target wasm32-unknown-unknown --profile "$profile"
rm -rf packages/core/wasm

set -- --target web --typescript
if [ "$profile" = release ]; then
  # Rust's function names add several MiB. Remove them after wasm-bindgen reads the
  # linker metadata, and keep them in dev builds for stack traces.
  set -- "$@" --remove-name-section
fi
wasm-bindgen "target/wasm32-unknown-unknown/$dir/usual_wasm.wasm" \
  --out-dir packages/core/wasm "$@"
