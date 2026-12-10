#!/bin/sh
# Builds the three WebAssembly targets and wasm-bindgen's JS/TS bindings into git-ignored
# folders under packages/core/:
#   - usual-wasm        -> packages/core/wasm        (Browser main editor, zero Office I/O)
#   - usual-wasm-io     -> packages/core/wasm-io     (Lazy .docx/.xlsx/.pptx Office I/O)
#   - usual-wasm-worker -> packages/core/wasm-worker (Headless Cloudflare DO / server runtime)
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
# linked module. Limit that growth in shipping release WASM builds while retaining full
# interactive performance (`inlinehint-threshold=100` for browser/IO, `50` for headless DO).
base_rustflags="${CARGO_TARGET_WASM32_UNKNOWN_UNKNOWN_RUSTFLAGS:-}"
if [ "$profile" = release ]; then
  app_rustflags="$base_rustflags -C llvm-args=-inline-threshold=15 -C llvm-args=-inlinehint-threshold=100"
  worker_rustflags="$base_rustflags -C llvm-args=-inline-threshold=15 -C llvm-args=-inlinehint-threshold=50"
else
  app_rustflags="$base_rustflags"
  worker_rustflags="$base_rustflags"
fi

# Build each WASM crate in a separate Cargo invocation so Cargo does NOT unify
# `usual-wasm-io`'s `files` features (DOCX/XLSX/PPTX + miniz_oxide) or `usual-wasm`'s
# `views`/`json-snapshots` features into `usual-wasm-worker`!
CARGO_TARGET_WASM32_UNKNOWN_UNKNOWN_RUSTFLAGS="$app_rustflags" \
  cargo build --quiet -p usual-wasm --target wasm32-unknown-unknown --profile "$profile"
CARGO_TARGET_WASM32_UNKNOWN_UNKNOWN_RUSTFLAGS="$app_rustflags" \
  cargo build --quiet -p usual-wasm-io --target wasm32-unknown-unknown --profile "$profile"
CARGO_TARGET_WASM32_UNKNOWN_UNKNOWN_RUSTFLAGS="$worker_rustflags" \
  cargo build --quiet -p usual-wasm-worker --target wasm32-unknown-unknown --profile "$profile"

rm -rf packages/core/wasm packages/core/wasm-io packages/core/wasm-worker

set -- --target web --typescript
if [ "$profile" = release ]; then
  # Rust's function names add several MiB. Remove them after wasm-bindgen reads the
  # linker metadata, and keep them in dev builds for stack traces.
  set -- "$@" --remove-name-section
fi

wasm-bindgen "target/wasm32-unknown-unknown/$dir/usual_wasm.wasm" \
  --out-dir packages/core/wasm "$@"
wasm-bindgen "target/wasm32-unknown-unknown/$dir/usual_wasm_io.wasm" \
  --out-dir packages/core/wasm-io "$@"
wasm-bindgen "target/wasm32-unknown-unknown/$dir/usual_wasm_worker.wasm" \
  --out-dir packages/core/wasm-worker "$@"

# Optional binaryen size pass when `wasm-opt` is available in PATH.
if [ "$profile" = release ] && command -v wasm-opt >/dev/null 2>&1; then
  for bg in \
    packages/core/wasm/usual_wasm_bg.wasm \
    packages/core/wasm-io/usual_wasm_io_bg.wasm \
    packages/core/wasm-worker/usual_wasm_worker_bg.wasm; do
    wasm-opt -Oz --enable-bulk-memory --enable-nontrapping-float-to-int "$bg" -o "$bg"
  done
fi
