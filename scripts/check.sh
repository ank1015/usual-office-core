#!/bin/sh
# The checks, in one command, stopping at the first that fails and saying which.
#
#   pnpm check          the fast ones: formatting, lint, types, boundaries, the Rust and
#                       TypeScript tests. Run them while working.
#   pnpm check:full     those, then the app built as it ships and tested in a browser.
#                       What CI runs: run it before a pull request.
#
# CI runs the Rust half (--rust) and the rest (--web) side by side.
set -eu
cd "$(dirname "$0")/.."

full=false
rust=true
web=true
rust_lint=true
rust_test=true
case "${1:-}" in
--full) full=true ;;
--rust) web=false ;;
--rust-lint) web=false rust_test=false ;;
--rust-test) web=false rust_lint=false ;;
--web) rust=false ;;
esac

# Each step's output is kept, and shown only when it fails: what passed is one line.
log=$(mktemp)
trap 'rm -f "$log"' EXIT
step() {
  name=$1
  shift
  printf '▶ %s' "$name"
  if "$@" >"$log" 2>&1; then
    printf ' ✓\n'
  else
    printf ' ✗\n\n'
    cat "$log"
    printf '\n✗ %s failed. Fix it, then run the checks again.\n' "$name" >&2
    exit 1
  fi
}

if [ "$web" = true ]; then
  step "Formatting (pnpm fix formats)" pnpm --silent prettier --check --log-level warn .
  step "Lint" pnpm --silent oxlint --deny-warnings
  step "Boundaries (boundaries.json)" node scripts/check-boundaries.ts
fi
if [ "$rust" = true ] && [ "$rust_lint" = true ]; then
  step "Rust formatting (pnpm fix formats)" cargo fmt --all --check
  step "Rust lint" cargo clippy --quiet --workspace --all-targets -- -D warnings
  step "Rust lint, for the browser" sh -c 'for f in book-core docs sheets canvas slides; do cargo clippy --quiet -p usual-wasm --target wasm32-unknown-unknown --no-default-features --features "$f" -- -D warnings || exit 1; done && cargo clippy --quiet -p usual-wasm-io --target wasm32-unknown-unknown -- -D warnings && cargo clippy --quiet -p usual-wasm-server --target wasm32-unknown-unknown -- -D warnings'
fi
if [ "$rust" = true ] && [ "$rust_test" = true ]; then
  step "Rust tests" cargo test --quiet --workspace
  # Each engine built on its own, with no other engine crate and none of the features the
  # workspace unifies: the engine conformance suite (docs/vision.md, Phase 1).
  step "Engine conformance, each engine alone" sh -c 'for e in docs sheets canvas slides; do cargo test --quiet -p "usual-$e" --test conformance || exit 1; done'
fi
if [ "$web" = true ]; then
  step "The engine, built for the browser" scripts/build-wasm.sh --dev
  step "The examples' own bundles" examples/custom-engine/build.sh
  step "Types" pnpm --silent tsc -p .
  step "TypeScript tests" pnpm --silent vitest run
  step "Examples" sh -c 'for e in examples/*/main.ts; do node "$e" >/dev/null || exit 1; done'
fi

if [ "$full" = true ]; then
  step "The app, built as it ships" pnpm --silent build
  step "The packages as published, in a project of their own" scripts/check-packed.sh
  step "Browser tests" pnpm --silent playwright test
fi

printf '✓ All checks passed.\n'
