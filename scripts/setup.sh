#!/bin/sh
# Makes a clean machine ready to work on this repository, with no questions asked: the same
# script sets up a laptop, CI and an agent's sandbox. Run it again at any time; it does only
# what is missing.
#
# It needs Node (the version in .nvmrc), curl, and a C toolchain for Rust's build scripts.
set -eu
cd "$(dirname "$0")/.."

want_node=$(cat .nvmrc)
have_node=$(node --version 2>/dev/null | sed 's/^v\([0-9]*\).*/\1/' || true)
if [ "$have_node" != "$want_node" ]; then
  echo "Node ${have_node:-is not installed}; this repository needs Node $want_node (.nvmrc)." >&2
  exit 1
fi

# pnpm, at the version package.json names. (Node no longer comes with corepack.)
want_pnpm=$(sed -n 's/.*"packageManager": "pnpm@\(.*\)".*/\1/p' package.json)
if [ "$(pnpm --version 2>/dev/null || true)" != "$want_pnpm" ]; then
  npm install --global "pnpm@$want_pnpm"
fi

# Rust, at the version rust-toolchain.toml names, with the wasm target.
if ! command -v rustup >/dev/null 2>&1; then
  curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh -s -- -y --default-toolchain none --profile minimal
  . "${CARGO_HOME:-$HOME/.cargo}/env"
fi
# What cargo installs goes in its own folder: on the path for the rest of this script, whether
# rustup was installed here or was there already.
export PATH="${CARGO_HOME:-$HOME/.cargo}/bin:$PATH"
rustup show active-toolchain >/dev/null 2>&1 || rustup toolchain install

# wasm-bindgen's command, at the version of the crate in Cargo.lock.
bindgen=$(sed -n '/^name = "wasm-bindgen"$/{n;s/^version = "\(.*\)"$/\1/p;}' Cargo.lock)
if [ "$(wasm-bindgen --version 2>/dev/null | cut -d' ' -f2)" != "$bindgen" ]; then
  cargo install wasm-bindgen-cli --version "$bindgen" --locked
fi

pnpm install --frozen-lockfile

browser=true
engine=true
for arg in "$@"; do
  case $arg in
    --no-browser) browser=false ;;
    --no-engine) engine=false ;;
  esac
done

# The browsers for the browser tests: Chromium, and Firefox and WebKit for the embed's;
# `--no-browser` where none are run (CI's other jobs). On Linux, with the system libraries
# they need.
if $browser; then
  if [ "$(uname)" = Linux ]; then
    pnpm exec playwright install --with-deps chromium firefox webkit
  else
    pnpm exec playwright install chromium firefox webkit
  fi
fi

# The engine for the browser, built for development; `--no-engine` where the next step
# builds it anyway (CI).
if $engine; then
  scripts/build-wasm.sh --dev
fi
echo "Ready. 'pnpm dev' runs the app, 'pnpm check' checks your work."
