#!/bin/sh
# Builds the split per-engine browser WebAssembly modules, lazy Office I/O module, and headless
# Cloudflare DO worker module with wasm-bindgen's JS/TS bindings into git-ignored folders under
# packages/core/:
#   - usual-wasm (book-core) -> packages/core/wasm-book   (BookModel + checkChange + hashAsset)
#   - usual-wasm (docs)      -> packages/core/wasm-docs   (Lazy Document engine)
#   - usual-wasm (sheets)    -> packages/core/wasm-sheets (Lazy Workbook / Sheets engine)
#   - usual-wasm (canvas)    -> packages/core/wasm-canvas (Lazy Canvas / HTML engine)
#   - usual-wasm (slides)    -> packages/core/wasm-slides (Lazy Slides / Deck engine)
#   - usual-wasm-io          -> packages/core/wasm-io     (Lazy .docx/.xlsx/.pptx Office I/O)
#   - usual-wasm-worker      -> packages/core/wasm-worker (Headless Cloudflare DO / server runtime)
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

rm -rf \
  packages/core/wasm \
  packages/core/wasm-book \
  packages/core/wasm-docs \
  packages/core/wasm-sheets \
  packages/core/wasm-canvas \
  packages/core/wasm-slides \
  packages/core/wasm-io \
  packages/core/wasm-worker

set -- --target web --typescript
if [ "$profile" = release ]; then
  # Rust's function names add several MiB. Remove them after wasm-bindgen reads the
  # linker metadata, and keep them in dev builds for stack traces.
  set -- "$@" --remove-name-section
fi

# Build each split browser module in its own Cargo invocation and bindgen immediately before
# the next feature build overwrites `usual_wasm.wasm`.
build_split() {
  feat=$1
  slug=$2
  shift 2
  CARGO_TARGET_WASM32_UNKNOWN_UNKNOWN_RUSTFLAGS="$app_rustflags" \
    cargo build --quiet -p usual-wasm --target wasm32-unknown-unknown --profile "$profile" \
      --no-default-features --features "$feat"
  wasm-bindgen "target/wasm32-unknown-unknown/$dir/usual_wasm.wasm" \
    --out-dir "packages/core/wasm-$slug" \
    --out-name "usual_wasm_$slug" "$@"
}

build_split book-core book "$@"
build_split docs docs "$@"
build_split sheets sheets "$@"
build_split canvas canvas "$@"
build_split slides slides "$@"

# Separate invocations for Office I/O and Cloudflare DO worker so Cargo never unifies features.
CARGO_TARGET_WASM32_UNKNOWN_UNKNOWN_RUSTFLAGS="$app_rustflags" \
  cargo build --quiet -p usual-wasm-io --target wasm32-unknown-unknown --profile "$profile"
wasm-bindgen "target/wasm32-unknown-unknown/$dir/usual_wasm_io.wasm" \
  --out-dir packages/core/wasm-io "$@"

CARGO_TARGET_WASM32_UNKNOWN_UNKNOWN_RUSTFLAGS="$worker_rustflags" \
  cargo build --quiet -p usual-wasm-worker --target wasm32-unknown-unknown --profile "$profile"
wasm-bindgen "target/wasm32-unknown-unknown/$dir/usual_wasm_worker.wasm" \
  --out-dir packages/core/wasm-worker "$@"

# Optional binaryen size pass when `wasm-opt` is available in PATH.
if [ "$profile" = release ] && command -v wasm-opt >/dev/null 2>&1; then
  for bg in \
    packages/core/wasm-book/usual_wasm_book_bg.wasm \
    packages/core/wasm-docs/usual_wasm_docs_bg.wasm \
    packages/core/wasm-sheets/usual_wasm_sheets_bg.wasm \
    packages/core/wasm-canvas/usual_wasm_canvas_bg.wasm \
    packages/core/wasm-slides/usual_wasm_slides_bg.wasm \
    packages/core/wasm-io/usual_wasm_io_bg.wasm \
    packages/core/wasm-worker/usual_wasm_worker_bg.wasm; do
    wasm-opt -Oz --enable-bulk-memory --enable-nontrapping-float-to-int "$bg" -o "$bg"
  done
fi
